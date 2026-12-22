"""Statische Konsistenzprüfungen der Templates und statischen Dateien (nur Standardbibliothek)."""

import re
from collections import Counter
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

import pytest

from conftest import SERVER_DIR


STATIC_DIR = SERVER_DIR / "static"
TEMPLATE_DIR = SERVER_DIR / "templates"

ALLOWED_HOSTS = {"cdn.jsdelivr.net", "cdn.socket.io", "unpkg.com"}

# Bekannter Mangel: Lucide wird ohne feste Version geladen.
# Der Eintrag kann entfallen, sobald die Version festgelegt ist.
KNOWN_UNPINNED = {"https://unpkg.com/lucide@latest"}

# Seite: (Template, Pfad). {sid} steht für eine frisch angelegte Sitzung.
PAGES = {
    "index": ("index.html", "/"),
    "new-template": ("vorlage_erstellen.html", "/vorlagen/neu"),
    "impressum": ("impressum.html", "/impressum"),
    "history": ("versionsverlauf.html", "/versionsverlauf"),
    "licenses": ("lizenzen.html", "/lizenzen"),
    "control": ("steuern.html", "/steuern"),
    "lb15": ("lb15.html", "/simulieren/lb15"),
    "k3": ("k3.html", "/simulieren/k3"),
    "control-session": ("steuern.html", "/steuern/{sid}"),
    "lb15-session": ("lb15.html", "/simulieren/lb15/{sid}"),
    "k3-session": ("k3.html", "/simulieren/k3/{sid}"),
    "report": ("auswertung.html", "/auswertung/{sid}"),
}

# Ohne eigene Seite: Grundgerüst sowie nicht geroutete Altdateien.
UNROUTED_TEMPLATES = {"base.html", "about.html", "simulieren.html"}

CSS_URL = re.compile(r"""url\(\s*(['"]?)(.*?)\1\s*\)|@import\s+(['"])(.*?)\3""")


class PageParser(HTMLParser):
    """Sammelt IDs, ID-Verweise, Bilder, Buttons und geladene Ressourcen."""

    def __init__(self, html):
        super().__init__()
        self.ids = []
        self.references = []  # (Element, Attribut, Ziel-ID)
        self.images_without_alt = []
        self.buttons = []  # [Element, zugänglicher Text, Attribute]
        self.resources = []  # URLs aus script[src] und link[href]
        self._button = None
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        attributes = {name: value or "" for name, value in attrs}
        element = f"<{tag}> in Zeile {self.getpos()[0]} {attributes}"
        if "id" in attributes:
            self.ids.append(attributes["id"])
        names = ["aria-labelledby", "aria-controls", "aria-describedby"]
        if tag == "label":
            names.append("for")
        for name in names:
            for target in attributes.get(name, "").split():
                self.references.append((element, name, target))
        if tag == "img":
            if "alt" not in attributes:
                self.images_without_alt.append(element)
            elif self._button:
                self._button[1] += attributes["alt"]
        if tag == "button":
            self._button = [element, "", attributes]
            self.buttons.append(self._button)
        if tag == "script" and attributes.get("src"):
            self.resources.append(attributes["src"])
        if tag == "link" and attributes.get("href"):
            self.resources.append(attributes["href"])

    def handle_data(self, data):
        if self._button:
            self._button[1] += data

    def handle_endtag(self, tag):
        if tag == "button":
            self._button = None


def external(urls):
    """Nur URLs mit eigenem Host, also auch protokollrelative."""
    return [url for url in urls if urlsplit(url).netloc]


def assert_allowed(urls, origin):
    for url in external(urls):
        parts = urlsplit(url)
        assert parts.scheme == "https", f"{origin}: nicht über https geladen: {url}"
        assert parts.hostname in ALLOWED_HOSTS, f"{origin}: nicht erlaubter Fremdserver: {url}"


@pytest.fixture(params=list(PAGES))
def page(request, client, session_factory, join_factory, taviq_module):
    """Rendert eine Seite und liefert (HTML, geparste Seite)."""
    _, path = PAGES[request.param]
    if "{sid}" in path:
        if request.param == "k3-session":
            response = client.post(
                "/api/sessions", json={"name": "Prüfung", "monitor_type": "k3"}
            )
            assert response.status_code == 201, response.get_json()
            session = response.get_json()
        else:
            session = session_factory()
        if request.param == "report":
            # Die Auswertung ist nur für Teilnehmende der Sitzung abrufbar.
            join_factory(session["id"], "instructor")
            taviq_module.sessions[session["id"]]["ended"] = True
        path = path.format(sid=session["id"])
    result = client.get(path)
    assert result.status_code == 200, f"{path} antwortet mit {result.status_code}"
    html = result.get_data(as_text=True)
    return html, PageParser(html)


def test_every_routed_template_is_checked():
    templates = {path.name for path in TEMPLATE_DIR.glob("*.html")}
    missing = templates - UNROUTED_TEMPLATES - {template for template, _ in PAGES.values()}
    assert not missing, f"Templates ohne Eintrag in PAGES: {sorted(missing)}"


def test_static_references_exist(page):
    html, _ = page
    references = set(re.findall(r"""(?<=["'(])/static/[^"'()\s<>]*""", html))
    assert references, "Keine /static/-Verweise gefunden, Prüfung wäre wirkungslos"
    missing = sorted(
        ref for ref in references
        if not (SERVER_DIR / unquote(urlsplit(ref).path).lstrip("/")).is_file()
    )
    assert not missing, f"Fehlende statische Dateien: {missing}"


def test_ids_are_unique(page):
    duplicates = [name for name, count in Counter(page[1].ids).items() if count > 1]
    assert not duplicates, f"Mehrfach vergebene IDs: {duplicates}"


def test_id_references_resolve(page):
    parsed = page[1]
    ids = set(parsed.ids)
    broken = [
        f"{element}: {name}={target!r}"
        for element, name, target in parsed.references
        if target not in ids
    ]
    assert not broken, "Verweise auf fehlende IDs:\n" + "\n".join(broken)


def test_images_have_alt(page):
    missing = page[1].images_without_alt
    assert not missing, "Bilder ohne alt:\n" + "\n".join(missing)


def test_buttons_have_accessible_name(page):
    unnamed = []
    for element, text, attributes in page[1].buttons:
        # Für Hilfstechnik und Tastatur entfernte Buttons brauchen keinen Namen.
        if attributes.get("aria-hidden") == "true" and attributes.get("tabindex") == "-1":
            continue
        names = (text, attributes.get("aria-label", ""), attributes.get("title", ""),
                 attributes.get("aria-labelledby", ""))
        if not any(name.strip() for name in names):
            unnamed.append(element)
    assert not unnamed, "Buttons ohne zugänglichen Namen:\n" + "\n".join(unnamed)


def test_external_resources_are_recognised():
    html = '<script src="https://a.example/x.js"></script><link href="/static/a.css" rel="stylesheet">'
    assert external(PageParser(html).resources) == ["https://a.example/x.js"]


def test_rendered_page_loads_only_allowed_hosts(page):
    assert_allowed(page[1].resources, "Seite")


@pytest.mark.parametrize("template", sorted(TEMPLATE_DIR.glob("*.html")), ids=lambda p: p.name)
def test_template_external_resources(template):
    resources = PageParser(template.read_text(encoding="utf-8")).resources
    assert_allowed(resources, template.name)
    unpinned = [
        url for url in external(resources)
        if url not in KNOWN_UNPINNED
        and (url.endswith("@latest") or not re.search(r"\d+\.\d+\.\d+", url))
    ]
    assert not unpinned, f"{template.name}: ohne feste Version geladen: {unpinned}"


def css_references(text):
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return [match.group(2) or match.group(4) or "" for match in CSS_URL.finditer(text)]


def test_css_reference_extraction():
    css = """/* url(alt.png) */ @import "a.css"; b { src: url( 'b.woff' ) } c { x: url(c.png) }"""
    assert css_references(css) == ["a.css", "b.woff", "c.png"]


@pytest.mark.parametrize("stylesheet", sorted(STATIC_DIR.rglob("*.css")), ids=lambda p: p.name)
def test_css_references_exist(stylesheet):
    for reference in css_references(stylesheet.read_text(encoding="utf-8")):
        parts = urlsplit(reference)
        if parts.scheme == "data" or (not parts.path and parts.fragment):
            continue
        assert not parts.netloc, f"{stylesheet.name}: lädt von Fremdserver: {reference}"
        base = SERVER_DIR if parts.path.startswith("/") else stylesheet.parent
        target = base / unquote(parts.path).lstrip("/")
        assert target.is_file(), f"{stylesheet.name}: url({reference}) zeigt ins Leere"
