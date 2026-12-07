"""Two-level TTL cache for expensive endpoint responses.

Level 1 — in-process dict: 0 ms latency, lost on restart.
Level 2 — SQLite ``cache`` table (``rc:`` key prefix): survives restarts.

Entries expire after ``ttl`` seconds (default 300).  The cache is wiped
after every sync cycle so stale data never persists past a data refresh.
SQLite errors are swallowed so they never break an API response.
"""
from __future__ import annotations

import json
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_DB_PATH = Path(__file__).resolve().parent.parent.parent / "data" / "cache.db"
_RC_PREFIX = "rc:"

# Level-1: in-process dict  {key: (value, unix_ts)}
_store: dict[str, tuple[Any, float]] = {}


# ── SQLite helpers ────────────────────────────────────────────────────────────

def _db_get(key: str) -> tuple[Any, float] | None:
    try:
        conn = sqlite3.connect(_DB_PATH)
        row = conn.execute(
            "SELECT payload, updated_at FROM cache WHERE key = ?",
            (_RC_PREFIX + key,),
        ).fetchone()
        conn.close()
    except Exception:
        return None
    if row is None:
        return None
    try:
        ts = datetime.fromisoformat(row[1]).timestamp()
        return json.loads(row[0]), ts
    except Exception:
        return None


def _db_put(key: str, value: Any) -> None:
    try:
        updated_at = datetime.now(timezone.utc).isoformat()
        # Pydantic v2 models have model_dump_json() which returns a JSON string directly.
        payload: str = (
            value.model_dump_json() if hasattr(value, "model_dump_json") else json.dumps(value)
        )
        conn = sqlite3.connect(_DB_PATH)
        conn.execute(
            "INSERT INTO cache (key, payload, updated_at) VALUES (?, ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET "
            "payload = excluded.payload, updated_at = excluded.updated_at",
            (_RC_PREFIX + key, payload, updated_at),
        )
        conn.commit()
        conn.close()
    except Exception:
        pass


def _db_delete_like(pattern: str) -> None:
    try:
        conn = sqlite3.connect(_DB_PATH)
        conn.execute("DELETE FROM cache WHERE key LIKE ?", (pattern,))
        conn.commit()
        conn.close()
    except Exception:
        pass


# ── Public API ────────────────────────────────────────────────────────────────

def get(key: str, ttl: int = 300) -> Any | None:
    # Level-1: in-memory
    entry = _store.get(key)
    if entry is not None:
        value, ts = entry
        if time.time() - ts <= ttl:
            return value
        del _store[key]

    # Level-2: SQLite (survives restarts)
    db_entry = _db_get(key)
    if db_entry is not None:
        value, ts = db_entry
        if time.time() - ts <= ttl:
            _store[key] = (value, ts)   # promote to level-1
            return value

    return None


def put(key: str, value: Any) -> None:
    _store[key] = (value, time.time())
    _db_put(key, value)


def invalidate_prefix(prefix: str) -> None:
    """Remove all entries whose key starts with *prefix*."""
    for k in [k for k in _store if k.startswith(prefix)]:
        del _store[k]
    _db_delete_like(_RC_PREFIX + prefix + "%")


def clear() -> None:
    """Wipe the entire response cache — called after a sync cycle completes."""
    _store.clear()
    _db_delete_like(_RC_PREFIX + "%")
