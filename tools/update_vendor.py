"""Erzeugt die lokal ausgelieferten Browserbibliotheken unter static/vendor.

Aufruf im Projektverzeichnis (benötigt Internet): python tools/update_vendor.py

Von Bootstrap und Lucide werden nur die Teile übernommen, die Vorlagen und
Skripte tatsächlich verwenden. Nach neuen Symbolen oder Bootstrap-Klassen das
Skript erneut ausführen. Für neue Versionen Version und Prüfsummen anpassen.
"""

import hashlib
from pathlib import Path
import re
import urllib.request


SERVER = Path(__file__).resolve().parents[1] / "flask-server"
VENDOR = SERVER / "static" / "vendor"
BOOTSTRAP, LUCIDE, SOCKET_IO = "bootstrap@5.3.8", "lucide@1.95.0", "socket.io-client@4.7.5"

# SHA-256 der Dateien aus den offiziellen npm-Paketen
SOURCES = {
    f"{BOOTSTRAP}/dist/css/bootstrap.css": "4a50207b956a4ab943640ee993118b554a34e96a23261cfe58b9aa1807a7849b",
    f"{BOOTSTRAP}/LICENSE": "4620c84ad5ce8602ff65640ed6b7c8b78ebb9e036584f0ebc1ccc88206a4bb51",
    f"{LUCIDE}/dist/umd/lucide.js": "65babc3dfd8d4f96719d82213c4750a4773dcd9af9de7679923f50549df92fee",
    f"{LUCIDE}/LICENSE": "b495047bd93a9b06913511076f504daba17d5bbeb3e0650f3bb53a4220329c57",
    f"{SOCKET_IO}/dist/socket.io.min.js": "73eba16bc895fdfa454e27ecb80def31ede8d861f99e175ff93b110eabec044f",
    f"{SOCKET_IO}/LICENSE": "62e2032a1e1458b1d92a62f5fc51be48e08b95062295c91a9f3bd3686809d37e",
    # In socket.io.min.js enthaltene Pakete mit eigenem Urhebervermerk
    "engine.io-client@6.5.4/LICENSE": "bb996a5665c8e18041251e833e52b590f0da5050c1878aa3e3a47f71bb16fa6d",
    "engine.io-parser@5.2.3/LICENSE": "d96e657000a00ad35280309c8a3d66db9c575efaa652720b82e619185581c835",
    "socket.io-parser@4.2.4/LICENSE": "56b7b228fde8d638cc7f1c3d0022cf111764083ac4f803b7a50a90388dce3788",
    "@socket.io/component-emitter@3.1.2/LICENSE": "0f0b408b8b871d983e767528c6dc51e0ad7efaa022890c449fe2b2e1ee24dbb7",
}


def download(name):
    with urllib.request.urlopen(f"https://unpkg.com/{name}", timeout=60) as response:
        data = response.read()
    if hashlib.sha256(data).hexdigest() != SOURCES[name]:
        raise SystemExit(f"Prüfsumme stimmt nicht: {name}")
    return data.decode("utf-8")


def project_sources():
    paths = [*SERVER.glob("templates/*.html"), *SERVER.glob("static/js/*.js")]
    return "\n".join(path.read_text(encoding="utf-8") for path in sorted(paths))


def used_icons(source):
    """Symbole aus data-lucide-Attributen und den beiden Stellen mit variablem Namen."""
    names = set(re.findall(r'data-lucide="([a-z0-9-]+)"', source))
    for expression in re.findall(
        r'setIconButtonText\(\s*[^,]+,([^,]+),|setAttribute\("data-lucide",([^;]+)\);', source
    ):
        names.update(re.findall(r'"([a-z0-9-]+)"', "".join(expression)))
    return names


def used_classes(source):
    names = set()
    for match in re.findall(
        r'class(?:Name)?\s*=\s*["\'`]([^"\'`]*)|classList\.\w+\(([^)]*)\)', source
    ):
        names.update(re.findall(r"[A-Za-z][\w-]*", " ".join(match)))
    return names


def css_blocks(css):
    """Liefert (Kopf, Inhalt) aller Blöcke der obersten Ebene."""
    position = 0
    while (start := css.find("{", position)) != -1:
        depth, end = 1, start + 1
        while depth:
            depth += {"{": 1, "}": -1}.get(css[end], 0)
            end += 1
        yield css[position:start].strip(), css[start + 1:end - 1]
        position = end


def reduce_css(css, classes):
    """Behält Regeln ohne Klassen und Regeln, deren Klassen alle verwendet werden."""
    result = []
    for head, body in css_blocks(css):
        if head.startswith("@media"):
            inner = reduce_css(body, classes)
            if inner:
                result.append(f"{head} {{\n{inner}\n}}")
        elif not head.startswith("@"):
            selectors = [
                selector.strip()
                for selector in re.split(r",(?![^()]*\))", head)
                if set(re.findall(r"\.([A-Za-z][\w-]*)", selector)) <= classes
                and "data-bs-theme=dark" not in selector
            ]
            if selectors:
                result.append(f"{', '.join(selectors)} {{{body.rstrip()}\n}}")
    return "\n".join(result)


def build_bootstrap(css, source):
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S).replace('@charset "UTF-8";', "")
    return (
        '@charset "UTF-8";\n'
        "/*!\n * Bootstrap v5.3.8 (https://getbootstrap.com/)\n"
        " * Copyright 2011-2025 The Bootstrap Authors\n"
        " * Licensed under MIT, siehe LICENSE.txt\n"
        " * Gekürzter Auszug für TAVIQ, erzeugt mit tools/update_vendor.py\n */\n"
        + reduce_css(css, used_classes(source)) + "\n"
    )


def build_lucide(script, source):
    runtime = script[:script.index("  const AArrowDown = [")]
    create_icons = script[script.index("  const createIcons = ("):script.index("  exports.AArrowDown")]
    icons, entries = [], []
    for name in sorted(used_icons(source)):
        key = "".join(part.capitalize() for part in name.split("-"))
        alias = re.search(rf"^    {key}: (\w+),?$", script, re.M)
        if not alias:
            raise SystemExit(f"Unbekanntes Lucide-Symbol: {name}")
        definition = re.search(rf"^  const {alias[1]} = \[(?:[^\n]+\];\n|\n.*?^  \];\n)", script, re.M | re.S)
        icons.append(definition[0].replace(f"const {alias[1]} =", f"const {key} =", 1))
        entries.append(key)
    return (
        runtime.replace(
            " */", " *\n * Gekürzter Auszug für TAVIQ, erzeugt mit tools/update_vendor.py\n */", 1
        )
        + "".join(icons)
        + f"\n  const iconAndAliases = {{ {', '.join(entries)} }};\n\n"
        + create_icons
        + "  exports.createIcons = createIcons;\n  exports.icons = iconAndAliases;\n\n}));\n"
    )


def main():
    files = {name: download(name) for name in SOURCES}
    source = project_sources()
    socket_licenses = [
        name for name in SOURCES
        if name.endswith("/LICENSE") and ("socket.io" in name or "engine.io" in name)
    ]
    output = {
        "bootstrap/bootstrap.css": build_bootstrap(files[f"{BOOTSTRAP}/dist/css/bootstrap.css"], source),
        "bootstrap/LICENSE.txt": files[f"{BOOTSTRAP}/LICENSE"],
        "lucide/lucide.js": build_lucide(files[f"{LUCIDE}/dist/umd/lucide.js"], source),
        "lucide/LICENSE.txt": files[f"{LUCIDE}/LICENSE"],
        "socket.io/socket.io.min.js": files[f"{SOCKET_IO}/dist/socket.io.min.js"],
        "socket.io/LICENSE.txt": "\n\n".join(
            f"=== {name.rsplit('/', 1)[0]} ===\n\n{files[name].strip()}" for name in socket_licenses
        ) + "\n",
    }
    for name, content in output.items():
        path = VENDOR / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content.encode("utf-8"))
        print(f"{name}: {path.stat().st_size} Bytes")


if __name__ == "__main__":
    main()
