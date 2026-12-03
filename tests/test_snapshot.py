import json
from datetime import datetime, timezone

from lanternfish import snapshot
from lanternfish.providers.base import Money, Usage, Window

RESET = datetime(2026, 11, 22, 12, tzinfo=timezone.utc)
UPDATED = datetime(2026, 11, 22, 9, 30, tzinfo=timezone.utc)

USAGES = [
    Usage("Claude", "C", plan="pro", windows=[Window("5-hour", 16.4, RESET),
                                              Window("Weekly", 104.0, None)]),
    Usage("Gemini", "G", windows=[Window("5-hour", 0, None, group="Claude & GPT")]),
    Usage("Codex", "X", error="network error"),
    Usage("DeepSeek API", None, money=[Money("Balance", 12.5, "CNY")]),
]


def test_shape():
    data = snapshot.to_dict(USAGES, UPDATED)
    assert data["version"] == 1
    assert data["title"] == "C 84% · G 100% · X —"
    claude, gemini, codex, deepseek = data["providers"]
    assert claude["plan"] == "pro" and claude["short"] == "C"
    assert claude["windows"][0]["left_percent"] == 83.6
    assert claude["windows"][1]["left_percent"] == 0.0    # clamped like the menu
    assert claude["windows"][1]["resets_at"] is None
    assert datetime.fromisoformat(claude["windows"][0]["resets_at"]) == RESET
    assert gemini["windows"][0]["group"] == "Claude & GPT"
    assert codex["error"] == "network error" and codex["windows"] == []
    assert deepseek["short"] is None
    assert deepseek["money"] == [{"label": "Balance", "amount": 12.5, "currency": "CNY"}]


def test_write_replaces_file(tmp_path):
    path = tmp_path / "sub" / "usage.json"
    snapshot.write(USAGES, UPDATED, path)
    snapshot.write(USAGES[:1], UPDATED, path)
    data = json.loads(path.read_text(encoding="utf-8"))
    assert [p["name"] for p in data["providers"]] == ["Claude"]
    assert [p.name for p in path.parent.iterdir()] == ["usage.json"]   # no temp files left
