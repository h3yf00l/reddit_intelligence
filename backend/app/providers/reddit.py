"""Approved Reddit OAuth Data API provider.

This provider is deliberately unreachable unless both explicit approval and
runtime-enable flags are true in the backend environment.
"""
from __future__ import annotations

import asyncio
import os
import time
from datetime import datetime, timezone
from typing import Any

import httpx


class RedditAPIError(RuntimeError):
    pass


class RedditProvider:
    TOKEN_URL = "https://www.reddit.com/api/v1/access_token"
    API_BASE = "https://oauth.reddit.com"

    def __init__(self) -> None:
        self.client_id = os.getenv("REDDIT_CLIENT_ID", "").strip()
        self.client_secret = os.getenv("REDDIT_CLIENT_SECRET", "").strip()
        self.user_agent = os.getenv("REDDIT_USER_AGENT", "").strip()
        if not all((self.client_id, self.client_secret, self.user_agent)):
            raise RedditAPIError("Reddit OAuth credentials and REDDIT_USER_AGENT must be configured on the backend.")
        self._http = httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=10.0))
        self._token: str | None = None
        self._token_expires_at = 0.0
        self._token_lock = asyncio.Lock()
        self._rate_lock = asyncio.Lock()
        self._next_request_at = 0.0
        self._profile_semaphore = asyncio.Semaphore(4)

    async def aclose(self) -> None:
        await self._http.aclose()

    async def _access_token(self) -> str:
        if self._token and time.monotonic() < self._token_expires_at:
            return self._token
        async with self._token_lock:
            if self._token and time.monotonic() < self._token_expires_at:
                return self._token
            try:
                response = await self._http.post(
                    self.TOKEN_URL,
                    auth=httpx.BasicAuth(self.client_id, self.client_secret),
                    data={"grant_type": "client_credentials"},
                    headers={"User-Agent": self.user_agent},
                )
                response.raise_for_status()
                payload = response.json()
            except (httpx.HTTPError, ValueError) as exc:
                raise RedditAPIError(f"Reddit OAuth token request failed: {exc}") from exc
            token = payload.get("access_token")
            if not token:
                raise RedditAPIError("Reddit OAuth response did not contain an access token.")
            self._token = token
            self._token_expires_at = time.monotonic() + max(60, int(payload.get("expires_in", 3600)) - 90)
            return token

    async def _wait_for_rate_limit(self) -> None:
        async with self._rate_lock:
            delay = self._next_request_at - time.monotonic()
            if delay > 0:
                await asyncio.sleep(delay)

    async def _request_json(self, path: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        for attempt in range(4):
            await self._wait_for_rate_limit()
            token = await self._access_token()
            try:
                response = await self._http.get(
                    f"{self.API_BASE}{path}",
                    params=params,
                    headers={"Authorization": f"Bearer {token}", "User-Agent": self.user_agent},
                )
            except httpx.HTTPError as exc:
                if attempt == 3:
                    raise RedditAPIError(f"Reddit request failed: {exc}") from exc
                await asyncio.sleep(min(2 ** attempt, 8))
                continue

            remaining = response.headers.get("x-ratelimit-remaining")
            reset = response.headers.get("x-ratelimit-reset")
            if remaining is not None and reset is not None:
                try:
                    if float(remaining) < 2:
                        async with self._rate_lock:
                            self._next_request_at = max(self._next_request_at, time.monotonic() + max(1.0, float(reset)))
                except ValueError:
                    pass

            if response.status_code == 401 and attempt < 3:
                self._token = None
                self._token_expires_at = 0
                continue
            if response.status_code == 429:
                retry_after = response.headers.get("retry-after", "")
                try:
                    delay = max(1.0, float(retry_after))
                except ValueError:
                    delay = min(5 * (attempt + 1), 30)
                async with self._rate_lock:
                    self._next_request_at = max(self._next_request_at, time.monotonic() + delay)
                if attempt == 3:
                    raise RedditAPIError("Reddit rate limit reached; retry after the indicated cooldown.")
                continue
            if response.status_code in (403, 404):
                raise RedditAPIError(f"Reddit denied or could not find the requested resource (HTTP {response.status_code}).")
            if response.status_code >= 500 and attempt < 3:
                await asyncio.sleep(min(2 ** attempt, 8))
                continue
            if response.is_error:
                raise RedditAPIError(f"Reddit API returned HTTP {response.status_code}: {response.text[:250]}")
            try:
                return response.json()
            except ValueError as exc:
                raise RedditAPIError("Reddit API returned invalid JSON.") from exc
        raise RedditAPIError("Reddit API request failed after retries.")

    async def latest_posts(self, subreddit: str, limit: int) -> list[dict[str, Any]]:
        posts: list[dict[str, Any]] = []
        after: str | None = None
        while len(posts) < limit:
            batch_limit = min(100, limit - len(posts))
            params: dict[str, Any] = {"limit": batch_limit, "raw_json": 1}
            if after:
                params["after"] = after
            payload = await self._request_json(f"/r/{subreddit}/new", params)
            listing = payload.get("data", {})
            children = listing.get("children", [])
            if not children:
                break
            for child in children:
                data = child.get("data", {})
                posts.append({
                    "id": data.get("id"),
                    "author": data.get("author"),
                    "created_utc": data.get("created_utc"),
                    "score": data.get("score"),
                    "num_comments": data.get("num_comments"),
                    "post_type": "link" if data.get("is_self") is False else "self",
                })
            after = listing.get("after")
            if not after:
                break
        return posts[:limit]

    async def author_profile(self, username: str) -> dict[str, Any] | None:
        async with self._profile_semaphore:
            try:
                payload = await self._request_json(f"/user/{username}/about", {"raw_json": 1})
            except RedditAPIError as exc:
                # Deleted, suspended or unavailable profiles should not abort a whole scan.
                if "HTTP 403" in str(exc) or "HTTP 404" in str(exc):
                    return None
                raise
            data = payload.get("data", {})
            created = data.get("created_utc")
            if created is None:
                return None
            created_at = datetime.fromtimestamp(float(created), tz=timezone.utc)
            age_days = max(0, (datetime.now(timezone.utc) - created_at).days)
            post_karma = int(data.get("link_karma", 0) or 0)
            comment_karma = int(data.get("comment_karma", 0) or 0)
            return {
                "username": username,
                "account_age_days": age_days,
                "post_karma": post_karma,
                "comment_karma": comment_karma,
                "combined_karma": post_karma + comment_karma,
                "synthetic": False,
            }
