"""AD LDAP authentication + JWT token utilities."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

import jwt

log = logging.getLogger(__name__)

_ALGORITHM = "HS256"


def validate_ad(username: str, password: str, ad_server: str, ad_domain: str) -> bool:
    """Try to bind to AD with user credentials. Returns True if valid."""
    try:
        from ldap3 import Server, Connection, ALL
        server = Server(ad_server, get_info=ALL, connect_timeout=5)
        upn = f"{username}@{ad_domain}"
        conn = Connection(server, user=upn, password=password, auto_bind=True, receive_timeout=8)
        conn.unbind()
        return True
    except Exception as exc:
        log.debug("AD auth failed for %s: %s", username, exc)
        return False


def create_token(username: str, secret: str, expire_hours: int) -> str:
    payload = {
        "sub": username.lower(),
        "exp": datetime.now(timezone.utc) + timedelta(hours=expire_hours),
        "iat": datetime.now(timezone.utc),
    }
    return jwt.encode(payload, secret, algorithm=_ALGORITHM)


def search_ad_users(query: str, ad_server: str, ad_domain: str, ad_base_dn: str,
                    bind_user: str, bind_password: str, limit: int = 15) -> list[dict]:
    """Search AD for users matching query. Returns list of {username, display_name}."""
    if not query or len(query) < 2:
        return []
    try:
        from ldap3 import Server, Connection, ALL, SUBTREE
        server = Server(ad_server, get_info=ALL, connect_timeout=5)
        upn = f"{bind_user}@{ad_domain}" if "@" not in bind_user else bind_user
        conn = Connection(server, user=upn, password=bind_password, auto_bind=True, receive_timeout=8)
        q = query.replace("*", "").replace("(", "").replace(")", "").replace("\\", "")
        ldap_filter = (
            f"(&(objectClass=user)(objectCategory=person)"
            f"(|(sAMAccountName={q}*)(displayName=*{q}*)(cn=*{q}*)))"
        )
        conn.search(
            ad_base_dn,
            ldap_filter,
            search_scope=SUBTREE,
            attributes=["sAMAccountName", "displayName"],
            size_limit=limit,
        )
        results = []
        for entry in conn.entries:
            sam = str(entry.sAMAccountName) if entry.sAMAccountName else None
            display = str(entry.displayName) if entry.displayName else None
            if sam and sam != "NONE":
                results.append({"username": sam.lower(), "display_name": display or sam})
        conn.unbind()
        return results
    except Exception as exc:
        log.warning("AD search failed (server=%s bind_user=%s): %s", ad_server, bind_user, exc)
        return []


def decode_token(token: str, secret: str) -> str | None:
    try:
        payload = jwt.decode(token, secret, algorithms=[_ALGORITHM])
        return payload.get("sub")
    except jwt.PyJWTError:
        return None
