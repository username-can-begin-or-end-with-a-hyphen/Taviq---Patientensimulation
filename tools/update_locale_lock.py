"""Gleicht .lock.json mit den Sprachkatalogen ab.

Aufruf im Projektverzeichnis:
    python tools/update_locale_lock.py             Hashes der Texte aktualisieren
    python tools/update_locale_lock.py --approve   zusätzlich Übersetzungen freigeben

--approve nur verwenden, wenn die deutschen Texte geprüft sind
(siehe docs/LOCALIZATION.md).
"""

import argparse
import hashlib
import json
from pathlib import Path

LOCALES = Path(__file__).resolve().parents[1] / "flask-server" / "static" / "locales"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digests(catalog):
    return {
        key: hashlib.sha256(text.encode("utf-8")).hexdigest()
        for key, text in catalog.items()
    }


def in_existing_order(new, old):
    """Behält die Reihenfolge der Datei bei, damit Diffs klein bleiben."""
    ordered = {key: new[key] for key in old if key in new}
    return {**ordered, **new}


def update_lock(directory, approve=False):
    """Schreibt die Hashes und liefert die noch nicht freigegebenen Schlüssel."""
    english = digests(read_json(directory / "en.json"))
    german = digests(read_json(directory / "de.json"))
    if english.keys() != german.keys():
        difference = ", ".join(sorted(english.keys() ^ german.keys()))
        raise SystemExit(f"Schlüssel fehlen in einem der Kataloge: {difference}")

    lock_path = directory / ".lock.json"
    lock = read_json(lock_path)
    entry = lock["locales"]["de"]
    approved = english if approve else {
        key: value
        for key, value in entry["approvedSourceHashes"].items()
        if key in english
    }
    lock["sourceHashes"] = in_existing_order(english, lock["sourceHashes"])
    entry["contentHashes"] = in_existing_order(german, entry["contentHashes"])
    entry["approvedSourceHashes"] = in_existing_order(
        approved, entry["approvedSourceHashes"]
    )
    lock_path.write_text(
        json.dumps(lock, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    return [key for key, value in english.items() if approved.get(key) != value]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--approve", action="store_true")
    pending = update_lock(LOCALES, parser.parse_args().approve)
    print("Lock-Datei aktualisiert.")
    if pending:
        print("Übersetzung noch nicht freigegeben:", *pending, sep="\n  ")
