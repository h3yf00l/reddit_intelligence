import os
from typing import Any

from app.providers.mock import MockProvider
from app.providers.reddit import RedditProvider


def live_reddit_is_enabled() -> bool:
    """Two-key gate: approval and explicit runtime enablement are both required."""
    approved = os.getenv("REDDIT_API_APPROVED", "false").strip().lower() == "true"
    enabled = os.getenv("REDDIT_LIVE_PROVIDER_ENABLED", "false").strip().lower() == "true"
    return approved and enabled


def provider_status() -> dict[str, Any]:
    approved = os.getenv("REDDIT_API_APPROVED", "false").strip().lower() == "true"
    enabled = os.getenv("REDDIT_LIVE_PROVIDER_ENABLED", "false").strip().lower() == "true"
    ready = all(os.getenv(k, "").strip() for k in ("REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET", "REDDIT_USER_AGENT"))
    active = approved and enabled and ready
    if not approved:
        reason = "Waiting for Reddit's written API approval."
    elif not enabled:
        reason = "Approval flag is set, but live access has not been enabled by the operator."
    elif not ready:
        reason = "Approved access is enabled, but OAuth credentials or User-Agent are missing."
    else:
        reason = "Approved Reddit API integration is enabled."
    return {"live_enabled": active, "approval_recorded": approved, "runtime_enabled": enabled, "credentials_configured": ready, "provider_mode": "reddit_live" if active else "synthetic_demo", "reason": reason}


def get_scan_provider():
    if live_reddit_is_enabled() and provider_status()["credentials_configured"]:
        return RedditProvider(), "reddit_live"
    return MockProvider(), "synthetic_demo"
