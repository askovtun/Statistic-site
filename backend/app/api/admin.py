"""Admin panel: user management + per-user nav visibility."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app.services import db, auth_service
from app.config import settings

router = APIRouter(prefix="/admin", tags=["admin"])

ALL_SECTIONS = ["dashboard", "cmdb", "resources", "monitoring", "security", "lifecycle", "topology"]

import re as _re
_NAV_ID_RE = _re.compile(r'^(nav\.[a-z0-9-]+|dashboard|cmdb|resources|monitoring|security|lifecycle|topology)$')


def _require_admin(request: Request) -> str:
    username: str = getattr(request.state, "username", "")
    if not username or not db.auth_is_admin(username):
        raise HTTPException(status_code=403, detail="Admin access required")
    return username


# ── AD user search ─────────────────────────────────────────────────────────

@router.get("/users/search")
async def search_users(request: Request, q: str = ""):
    _require_admin(request)
    bind_user = settings.ad_bind_user or settings.vcenter_user
    bind_password = settings.ad_bind_password or settings.vcenter_password
    if not bind_user or not bind_password:
        return []
    return auth_service.search_ad_users(
        q,
        settings.ad_server,
        settings.ad_domain,
        settings.ad_base_dn,
        bind_user,
        bind_password,
    )


# ── Users ──────────────────────────────────────────────────────────────────

class UserIn(BaseModel):
    username: str
    is_admin: bool = False


@router.get("/users")
async def list_users(request: Request):
    _require_admin(request)
    return db.auth_list_users()


@router.post("/users", status_code=201)
async def add_user(body: UserIn, request: Request):
    _require_admin(request)
    uname = body.username.strip().lower()
    if not uname:
        raise HTTPException(status_code=400, detail="Username required")
    return db.auth_add_user(uname, body.is_admin)


@router.delete("/users/{username}", status_code=204)
async def delete_user(username: str, request: Request):
    me = _require_admin(request)
    if username.lower() == me.lower():
        raise HTTPException(status_code=400, detail="Cannot delete yourself")
    db.auth_delete_user(username)


@router.patch("/users/{username}")
async def update_user(username: str, body: UserIn, request: Request):
    _require_admin(request)
    ok = db.auth_set_admin(username, body.is_admin)
    if not ok:
        raise HTTPException(status_code=404, detail="User not found")
    return {"username": username.lower(), "is_admin": body.is_admin}


# ── Nav visibility ──────────────────────────────────────────────────────────

@router.get("/nav/{username}")
async def get_nav(username: str, request: Request):
    _require_admin(request)
    overrides = db.nav_get_visibility(username.lower())
    result = {s: overrides.get(s, True) for s in ALL_SECTIONS}
    for k, v in overrides.items():
        result[k] = v  # include item-level nav.* keys
    return result


@router.put("/nav/{username}/{section_id}")
async def set_nav(username: str, section_id: str, request: Request, visible: bool = True):
    _require_admin(request)
    if not _NAV_ID_RE.match(section_id):
        raise HTTPException(status_code=400, detail=f"Invalid section id: {section_id}")
    db.nav_set_visibility(username.lower(), section_id, visible)
    return {"username": username.lower(), "section_id": section_id, "visible": visible}


@router.delete("/nav/{username}")
async def reset_nav(username: str, request: Request):
    _require_admin(request)
    db.nav_reset_visibility(username.lower())
    return {"ok": True}
