"""TAVIQ muss ohne Internet laufen: alle Browserbibliotheken liegen lokal vor."""

import importlib.util
from pathlib import Path
import re

import pytest


ROOT = Path(__file__).resolve().parents[1]
SERVER = ROOT / "flask-server"
VENDOR = SERVER / "static" / "vendor"
SOURCES = sorted(
    [
        *SERVER.glob("templates/*.html"),
        *SERVER.glob("static/css/*.css"),
        *SERVER.glob("static/js/*.js"),
    ]
)


@pytest.fixture(scope="module")
def update_vendor():
    spec = importlib.util.spec_from_file_location(
        "update_vendor", ROOT / "tools" / "update_vendor.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.parametrize("path", SOURCES, ids=lambda path: path.name)
def test_no_resource_is_loaded_from_a_foreign_server(path):
    source = path.read_text(encoding="utf-8")
    # Normale Links (<a href>) sind erlaubt, sie laden beim Öffnen der Seite nichts.
    external = re.findall(
        r"""<(?:script|link|img|iframe|source|audio|video)\b[^>]*?(?:src|href)=["'](?:https?:)?//[^"']+"""
        r"""|(?:@import\s+|url\(\s*)["']?(?:https?:)?//[^"')]+"""
        r"""|(?:fetch|import|importScripts)\(\s*["'`](?:https?:)?//[^"'`]+""",
        source,
        re.I,
    )
    assert not external, external


def test_every_used_icon_is_included(update_vendor):
    script = (VENDOR / "lucide" / "lucide.js").read_text(encoding="utf-8")
    included = set(re.search(r"iconAndAliases = \{ (.*?) \}", script)[1].split(", "))
    used = {
        "".join(part.capitalize() for part in name.split("-"))
        for name in update_vendor.used_icons(update_vendor.project_sources())
    }
    assert {"Moon", "Sun", "Eye"} <= used
    assert used <= included, f"tools/update_vendor.py ausführen: {sorted(used - included)}"


def test_css_excerpt_keeps_only_used_rules(update_vendor):
    css = (
        "a, .used, .x { color: red; }\n.x:not(.used, a) { top: 0; }\n"
        "@media (min-width: 1px) { .used { top: 1px; } .x { top: 2px; } }\n"
        "@media print { .x { top: 3px; } }\n@keyframes k { to { top: 0; } }"
    )
    result = " ".join(update_vendor.reduce_css(css, {"used"}).split())
    assert result == (
        "a, .used { color: red; } @media (min-width: 1px) { .used { top: 1px; } }"
    )


def test_socket_io_client_is_the_unmodified_release(update_vendor):
    content = (VENDOR / "socket.io" / "socket.io.min.js").read_bytes()
    expected = update_vendor.SOURCES["socket.io-client@4.7.5/dist/socket.io.min.js"]
    digest = update_vendor.hashlib.sha256(content.replace(b"\r\n", b"\n")).hexdigest()
    assert digest == expected


@pytest.mark.parametrize(
    "library,notices",
    [
        ("bootstrap", ["The Bootstrap Authors"]),
        ("lucide", ["Lucide Icons and Contributors", "Cole Bemis"]),
        ("socket.io", ["Guillermo Rauch", "engine.io-client", "component-emitter"]),
    ],
)
def test_license_texts_are_shipped_and_shown(client, library, notices):
    url = f"/static/vendor/{library}/LICENSE.txt"
    assert url in client.get("/lizenzen").get_data(as_text=True)
    response = client.get(url)
    assert response.status_code == 200
    text = response.get_data(as_text=True)
    assert "ermission" in text
    for notice in notices:
        assert notice in text
