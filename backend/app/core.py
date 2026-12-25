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


def get_user_client(access_token: str) -> Client:
    """Create a Supabase client scoped to the signed-in user's JWT.

    PostgREST then evaluates every database request using that user's identity
    and the table's Row Level Security policies. No service-role key is needed.
    """
    url = os.getenv("SUPABASE_URL", "").strip()
    key = os.getenv("SUPABASE_ANON_KEY", "").strip()
    if not url or not key:
        raise HTTPException(status_code=503, detail="Supabase database access is not configured on the API.")
    if not access_token or not access_token.strip():
        raise HTTPException(status_code=401, detail="Sign in first.")
    client = create_client(url, key)
    client.postgrest.auth(access_token.strip())
    return client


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
        return {"id": str(user.id), "email": user.email, "access_token": token}
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=401, detail="Your session is invalid or expired. Sign in again.")
