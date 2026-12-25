import asyncio
import csv
import io
import os
import re
from datetime import datetime, timezone
from typing import Any

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from supabase import Client

load_dotenv()

from app.analyzers.eligibility import summarize_authors
from app.core import get_user_client, require_user
from app.providers.factory import get_scan_provider, provider_status
from app.providers.mock import MockProvider
from app.providers.reddit import RedditAPIError

app = FastAPI(title="Reddit Intelligence API", version="0.3.0")
origins = [x.strip() for x in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",") if x.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=True, allow_methods=["GET", "POST", "OPTIONS"], allow_headers=["Authorization", "Content-Type"])
demo_provider = MockProvider()

class ScanRequest(BaseModel):
    subreddit: str = Field(min_length=2, max_length=23)
    post_limit: int = Field(default=200, ge=10, le=1000)


def normalize_subreddit(value: str) -> str:
    name = value.strip().removeprefix("r/").strip()
    if not re.fullmatch(r"[A-Za-z0-9_]{2,21}", name):
        raise HTTPException(status_code=400, detail="Enter a valid subreddit name (2–21 letters, numbers or underscores).")
    return name


def db_error(exc: Exception) -> HTTPException:
    return HTTPException(status_code=502, detail=f"Database operation failed: {str(exc)[:300]}")


async def build_preview(subreddit: str, post_limit: int, active_provider: Any, mode: str) -> dict[str, Any]:
    posts = await active_provider.latest_posts(subreddit, post_limit)
    author_names: dict[str, str] = {}
    author_occurrences = 0
    for post in posts:
        username = (post.get("author") or "").strip()
        key = username.casefold()
        if not username or key in {"[deleted]", "deleted", "automoderator"}:
            continue
        author_occurrences += 1
        author_names.setdefault(key, username)

    # Profile lookups run concurrently; the live provider applies its own bounded semaphore.
    names = list(author_names.values())
    profiles = await asyncio.gather(*(active_provider.author_profile(name) for name in names))
    authors: list[dict[str, Any]] = []
    unavailable = 0
    for username, profile in zip(names, profiles):
        if profile is None:
            unavailable += 1
            authors.append({"username": username, "account_age_days": None, "post_karma": None,
                            "comment_karma": None, "combined_karma": None,
                            "synthetic": mode == "synthetic_demo"})
        else:
            authors.append(profile)

    statistics = summarize_authors(authors)
    statistics["posts_authors_seen"] = author_occurrences
    statistics["unique_authors"] = len(author_names)
    statistics["duplicate_author_records_removed"] = max(0, author_occurrences - len(author_names))
    statistics["profiles_unavailable"] = unavailable
    return {
        "subreddit": subreddit,
        "post_limit": post_limit,
        "data_mode": mode,
        "post_count": len(posts),
        "statistics": statistics,
        "authors": authors,
    }


@app.get("/health")
async def health():
    return {"status": "ok", "data_mode": provider_status()["provider_mode"], "persistence": bool(os.getenv("SUPABASE_URL"))}


@app.get("/api/provider-status")
async def get_provider_status():
    return provider_status()


@app.post("/api/scans/preview")
async def preview_scan(req: ScanRequest):
    # Preview remains synthetic even after live access is approved; saved scans use the selected provider.
    return await build_preview(normalize_subreddit(req.subreddit), req.post_limit, demo_provider, "synthetic_demo")


@app.post("/api/scans")
async def create_scan(req: ScanRequest, user: dict[str, Any] = Depends(require_user)):
    subreddit = normalize_subreddit(req.subreddit)
    db: Client = get_user_client(user["access_token"])
    now = datetime.now(timezone.utc).isoformat()
    scan_id: str | None = None
    active_provider: Any = None
    try:
        active_provider, provider_mode = get_scan_provider()
        sub_result = db.table("subreddits").upsert(
            {"owner_id": user["id"], "name": subreddit, "display_name": subreddit},
            on_conflict="owner_id,name",
        ).execute()
        subreddit_row = sub_result.data[0]
        created = db.table("scans").insert({
            "owner_id": user["id"], "subreddit_id": subreddit_row["id"],
            "status": "running", "provider_mode": provider_mode,
            "requested_post_limit": req.post_limit, "started_at": now,
        }).execute()
        scan_id = created.data[0]["id"]
        report = await build_preview(subreddit, req.post_limit, active_provider, provider_mode)
        rows = [{
            "scan_id": scan_id, "username": a["username"],
            "account_age_days": a.get("account_age_days"),
            "post_karma": a.get("post_karma"),
            "comment_karma": a.get("comment_karma"),
            "combined_karma": a.get("combined_karma"),
            "synthetic": bool(a.get("synthetic", provider_mode == "synthetic_demo")),
        } for a in report["authors"]]
        if rows:
            db.table("author_snapshots").insert(rows).execute()
        db.table("scans").update({
            "status": "completed", "posts_collected": report["post_count"],
            "unique_authors": report["statistics"]["unique_authors"],
            "statistics": report["statistics"], "completed_at": datetime.now(timezone.utc).isoformat(),
        }).eq("id", scan_id).eq("owner_id", user["id"]).execute()
        return {"id": scan_id, **report}
    except HTTPException:
        raise
    except RedditAPIError as exc:
        if scan_id:
            try:
                db.table("scans").update({"status": "failed", "error_message": str(exc)[:500]}).eq("id", scan_id).eq("owner_id", user["id"]).execute()
            except Exception:
                pass
        raise HTTPException(status_code=502, detail=str(exc))
    except Exception as exc:
        if scan_id:
            try:
                db.table("scans").update({"status": "failed", "error_message": str(exc)[:500]}).eq("id", scan_id).eq("owner_id", user["id"]).execute()
            except Exception:
                pass
        raise db_error(exc)
    finally:
        close_provider = getattr(active_provider, "aclose", None)
        if close_provider is not None:
            await close_provider()


@app.get("/api/scans")
async def list_scans(user: dict[str, Any] = Depends(require_user), limit: int = 50):
    db = get_user_client(user["access_token"])
    try:
        result = db.table("scans").select("id,status,provider_mode,requested_post_limit,posts_collected,unique_authors,statistics,created_at,completed_at,subreddits(name)").eq("owner_id", user["id"]).order("created_at", desc=True).limit(max(1, min(limit, 100))).execute()
        return {"items": result.data or []}
    except Exception as exc:
        raise db_error(exc)


@app.get("/api/scans/{scan_id}")
async def get_scan(scan_id: str, user: dict[str, Any] = Depends(require_user)):
    db = get_user_client(user["access_token"])
    try:
        result = db.table("scans").select("*,subreddits(name),author_snapshots(username,account_age_days,post_karma,comment_karma,combined_karma,synthetic,captured_at)").eq("id", scan_id).eq("owner_id", user["id"]).maybe_single().execute()
        if not result.data:
            raise HTTPException(status_code=404, detail="Scan not found.")
        return result.data
    except HTTPException:
        raise
    except Exception as exc:
        raise db_error(exc)


@app.get("/api/scans/{scan_id}/export.csv")
async def export_scan(scan_id: str, user: dict[str, Any] = Depends(require_user)):
    db = get_user_client(user["access_token"])
    try:
        scan = db.table("scans").select("id,subreddits(name)").eq("id", scan_id).eq("owner_id", user["id"]).maybe_single().execute()
        if not scan.data:
            raise HTTPException(status_code=404, detail="Scan not found.")
        authors = db.table("author_snapshots").select("username,account_age_days,post_karma,comment_karma,combined_karma,synthetic,captured_at").eq("scan_id", scan_id).order("username").execute().data or []
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=["username", "account_age_days", "post_karma", "comment_karma", "combined_karma", "synthetic", "captured_at"])
        writer.writeheader()
        writer.writerows(authors)
        name = (scan.data.get("subreddits") or {}).get("name", "subreddit")
        return StreamingResponse(iter([output.getvalue()]), media_type="text/csv", headers={"Content-Disposition": f'attachment; filename="{name}-authors-{scan_id[:8]}.csv"'})
    except HTTPException:
        raise
    except Exception as exc:
        raise db_error(exc)
