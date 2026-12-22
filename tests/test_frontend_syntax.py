"""JavaScript-Syntaxprüfung ohne Browserlaufzeit."""

from pathlib import Path

import pytest

from js_runtime import run_javascript


PROJECT_ROOT = Path(__file__).resolve().parents[1]
JS_DIRECTORY = PROJECT_ROOT / "flask-server" / "static" / "js"
SCRIPTS = sorted(JS_DIRECTORY.glob("*.js"))


def test_frontend_javascript_files_exist():
    assert SCRIPTS, "Keine JavaScript-Dateien im Frontend gefunden."


@pytest.mark.parametrize("script", SCRIPTS, ids=lambda path: path.name)
def test_frontend_javascript_file_parses(script):
    # new Function() übersetzt den Quelltext, ohne ihn auszuführen.
    result = run_javascript(
        'new Function(require("fs").readFileSync(process.argv[1], "utf8"));',
        script,
    )
    assert result.returncode == 0, result.stderr or result.stdout
