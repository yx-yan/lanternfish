"""Usage as JSON, for other programs to show (the VS Code extension reads it).

The menu bar app rewrites SNAPSHOT_FILE after every fetch; `lanternfish --json` prints the same
shape from a fresh fetch. Readers should check `version` and ignore keys they do not know.
"""

from __future__ import annotations

import json
import os
import tempfile
from datetime import datetime
from pathlib import Path

from .format import left, title
from .providers.base import Usage

VERSION = 1
SNAPSHOT_FILE = Path.home() / "Library" / "Application Support" / "Lanternfish" / "usage.json"


def _time(value: datetime | None) -> str | None:
    return value.astimezone().isoformat(timespec="seconds") if value else None


def to_dict(usages: list[Usage], updated: datetime) -> dict:
    return {
        "version": VERSION,
        "updated": _time(updated),
        "title": title(usages),
        "providers": [{
            "name": usage.name,
            "short": usage.short,
            "plan": usage.plan,
            "error": usage.error,
            "rate_limited": usage.rate_limited,
            "token_expired": usage.token_expired,
            "retry_at": _time(usage.retry_at),
            "stale_at": _time(usage.stale_at),
            "windows": [{
                "label": window.label,
                "group": window.group,
                "used_percent": window.used_percent,
                "left_percent": left(window),
                "resets_at": _time(window.resets_at),
            } for window in usage.windows],
            "money": [{
                "label": value.label,
                "amount": value.amount,
                "currency": value.currency,
            } for value in usage.money],
        } for usage in usages],
    }


def dumps(usages: list[Usage], updated: datetime) -> str:
    return json.dumps(to_dict(usages, updated), ensure_ascii=False, indent=2)


def write(usages: list[Usage], updated: datetime, path: Path = SNAPSHOT_FILE) -> None:
    """Replace the file atomically, so a reader never sees half of it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".usage-", suffix=".json")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            file.write(dumps(usages, updated) + "\n")
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
