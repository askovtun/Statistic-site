"""Authentication endpoints: login + me."""
from __future__ import annotations

import re as _re

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app.config import settings
from app.services import auth_service, db

router = APIRouter(tags=["auth"])


class LoginRequest(BaseModel):
    username: str
    password: str


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    username: str
    is_admin: bool


class MeResponse(BaseModel):
    username: str
    is_admin: bool
    nav: dict[str, bool]


@router.post("/auth/login", response_model=LoginResponse)
async def login(body: LoginRequest):
    uname = body.username.strip().lower()
    if not uname or not body.password:
        raise HTTPException(status_code=400, detail="Username and password required")

    if settings.auth_enabled:
        ok = auth_service.validate_ad(uname, body.password, settings.ad_server, settings.ad_domain)
        if not ok:
            raise HTTPException(status_code=401, detail="Invalid credentials")
        if not db.auth_is_allowed(uname):
            raise HTTPException(status_code=403, detail="Access denied — contact administrator")

    token = auth_service.create_token(uname, settings.jwt_secret or "dev-secret", settings.jwt_expire_hours)
    return LoginResponse(
        access_token=token,
        username=uname,
        is_admin=db.auth_is_admin(uname),
    )


@router.get("/auth/me", response_model=MeResponse)
async def me(request: Request):
    username: str = getattr(request.state, "username", "anonymous")
    overrides = db.nav_get_visibility(username)
    # Include both group defaults and item-level overrides
    nav = {s: overrides.get(s, True) for s in ["dashboard", "cmdb", "resources", "monitoring", "security", "lifecycle", "topology"]}
    for k, v in overrides.items():
        nav[k] = v
    return MeResponse(
        username=username,
        is_admin=db.auth_is_admin(username),
        nav=nav,
    )


@router.post("/auth/logout")
async def logout():
    return {"ok": True}


# ── User nav settings (self-service, no admin required) ──────────────────────

# Top-level group IDs
_GROUP_SECTIONS = ["dashboard", "cmdb", "resources", "monitoring", "security", "lifecycle", "topology"]

_NAV_ID_RE = _re.compile(r'^(nav\.[a-z0-9-]+|dashboard|cmdb|resources|monitoring|security|lifecycle|topology)$')


def _build_nav(overrides: dict) -> dict:
    """Merge stored overrides with group defaults (True when missing)."""
    result = {s: overrides.get(s, True) for s in _GROUP_SECTIONS}
    for k, v in overrides.items():
        result[k] = v  # include item-level nav.* keys
    return result


@router.get("/user/nav")
async def get_my_nav(request: Request):
    username: str = getattr(request.state, "username", "")
    if not username:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return _build_nav(db.nav_get_visibility(username))


@router.put("/user/nav/{section_id}")
async def set_my_nav(section_id: str, request: Request, visible: bool = True):
    username: str = getattr(request.state, "username", "")
    if not username:
        raise HTTPException(status_code=401, detail="Not authenticated")
    if not _NAV_ID_RE.match(section_id):
        raise HTTPException(status_code=400, detail=f"Invalid section id: {section_id}")
    db.nav_set_visibility(username, section_id, visible)
    return _build_nav(db.nav_get_visibility(username))


@router.delete("/user/nav")
async def reset_my_nav(request: Request):
    username: str = getattr(request.state, "username", "")
    if not username:
        raise HTTPException(status_code=401, detail="Not authenticated")
    db.nav_reset_visibility(username)
    return {s: True for s in _GROUP_SECTIONS}
