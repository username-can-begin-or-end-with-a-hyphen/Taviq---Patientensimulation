"""JavaScript-Laufzeit für Tests: Node.js, unter macOS ersatzweise das mitgelieferte jsc."""

import os
from pathlib import Path
import shutil
import subprocess

import pytest


NODE = shutil.which("node")
JSC = Path(
    "/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc"
)

# Bildet den kleinen Teil der Node.js-API nach, den die Testskripte verwenden.
_JSC_PRELUDE = r"""
const process = { argv: ["jsc", ...arguments] };
const require = name => ({
    fs: { readFileSync: path => readFile(path) },
    vm: {
        runInNewContext: (source, context) =>
            new Function(...Object.keys(context), source)(...Object.values(context))
    }
})[name];
"""


def run_javascript(script, *arguments):
    """Führt ein Skript aus; ``process.argv[1:]`` enthält die Argumente."""
    values = [str(argument) for argument in arguments]
    if NODE:
        command = [NODE, "-e", script, *values]
    elif JSC.exists():
        command = [str(JSC), "-e", _JSC_PRELUDE + script, "--", *values]
    elif os.environ.get("CI"):
        # In der CI darf die Prüfung nicht unbemerkt entfallen.
        pytest.fail("In der CI wird Node.js für die JavaScript-Tests benötigt.")
    else:
        pytest.skip("Weder Node.js noch jsc ist verfügbar.")
    return subprocess.run(
        command, capture_output=True, text=True, encoding="utf-8", check=False, timeout=60
    )
