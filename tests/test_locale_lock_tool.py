"""Prüft das Hilfsskript für die Lock-Datei der Sprachkataloge."""

import importlib.util
import json
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "tools" / "update_locale_lock.py"
spec = importlib.util.spec_from_file_location("update_locale_lock", SCRIPT)
tool = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tool)


def write(directory, english, german):
    for name, catalog in (("en", english), ("de", german)):
        (directory / f"{name}.json").write_text(json.dumps(catalog), encoding="utf-8")
    (directory / ".lock.json").write_text(
        json.dumps({
            "sourceLocale": "en",
            "sourceHashes": {},
            "locales": {"de": {"contentHashes": {}, "approvedSourceHashes": {}}},
        }),
        encoding="utf-8",
    )


def test_unapproved_keys_are_reported_until_approved(tmp_path):
    write(tmp_path, {"a.b.c": "Save"}, {"a.b.c": "Speichern"})

    assert tool.update_lock(tmp_path) == ["a.b.c"]
    assert tool.update_lock(tmp_path, approve=True) == []

    lock = json.loads((tmp_path / ".lock.json").read_text(encoding="utf-8"))
    assert lock["locales"]["de"]["approvedSourceHashes"] == lock["sourceHashes"]


def test_missing_keys_abort(tmp_path):
    write(tmp_path, {"a.b.c": "Save"}, {})
    with pytest.raises(SystemExit, match="a.b.c"):
        tool.update_lock(tmp_path)
