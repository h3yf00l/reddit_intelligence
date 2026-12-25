import os
from functools import lru_cache
from typing import Any

from fastapi import Header, HTTPException
from supabase import Client, create_client


@lru_cache(maxsize=1)
def get_auth_client() -> Client:
    url = os.getenv("SUPABASE_URL", "").strip()
    key = os.getenv("SUPABASE_ANON_KEY", "").strip()
    if not url or not key:
        raise HTTPException(status_code=503, detail="Supabase auth is not configured on the API.")
    return create_client(url, key)


@lru_cache(maxsize=1)
def get_admin_client() -> Client:
    url = os.getenv("SUPABASE_URL", "").strip()
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
    if not url or not key:
        raise HTTPException(status_code=503, detail="Supabase service role is not configured on the API.")
    return create_client(url, key)


async def require_user(authorization: str | None = Header(default=None)) -> dict[str, Any]:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Sign in first to save and view scans.")
    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Missing access token.")
    try:
        response = get_auth_client().auth.get_user(token)
        user = response.user
        if not user:
            raise ValueError("No user in auth response")
        return {"id": str(user.id), "email": user.email}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=401, detail="Your session is invalid or expired. Sign in again.")
