"""Checks the keyed locale catalogs and their translation review metadata."""

import gzip
import hashlib
import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[1]
LOCALE_DIRECTORY = PROJECT_ROOT / "flask-server" / "static" / "locales"
JAVASCRIPT_DIRECTORY = PROJECT_ROOT / "flask-server" / "static" / "js"
KEY_PATTERN = re.compile(r"^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*){2}$")
NODE = shutil.which("node")


def _read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def _digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def test_locale_catalogs_use_aligned_semantic_keys():
    english = _read_json(LOCALE_DIRECTORY / "en.json")
    german = _read_json(LOCALE_DIRECTORY / "de.json")

    assert english
    assert english.keys() == german.keys()
    assert all(KEY_PATTERN.fullmatch(key) for key in english)
    assert all(isinstance(value, str) and value for value in english.values())
    assert all(isinstance(value, str) and value for value in german.values())
    placeholders = re.compile(r"\{([A-Za-z][A-Za-z0-9_]*)\}")
    assert all(
        set(placeholders.findall(english[key]))
        == set(placeholders.findall(german[key]))
        for key in english
    )


def test_translation_lock_tracks_source_and_approved_locale_hashes():
    english = _read_json(LOCALE_DIRECTORY / "en.json")
    german = _read_json(LOCALE_DIRECTORY / "de.json")
    lock = _read_json(LOCALE_DIRECTORY / ".lock.json")
    german_lock = lock["locales"]["de"]

    expected_source_hashes = {key: _digest(value) for key, value in english.items()}
    expected_target_hashes = {key: _digest(value) for key, value in german.items()}
    assert lock["sourceLocale"] == "en"
    assert lock["sourceHashes"] == expected_source_hashes
    assert german_lock["contentHashes"] == expected_target_hashes
    assert german_lock["approvedSourceHashes"] == expected_source_hashes


def test_flask_pages_load_the_keyed_catalogs(client):
    response = client.get("/")

    assert response.status_code == 200
    html = response.get_data(as_text=True)
    assert 'src="/locales.js"' in html
    script_response = client.get("/locales.js")
    assert script_response.status_code == 200
    match = re.search(
        r"window\.TaviqI18nData = (.*);",
        script_response.get_data(as_text=True),
        re.DOTALL,
    )
    assert match

    data = json.loads(match.group(1))
    assert data["locales"]["en"]
    assert data["locales"]["en"].keys() == data["locales"]["de"].keys()
    assert "sourceKeys" not in data


def test_locales_script_is_compressed_and_revalidated(client):
    plain = client.get("/locales.js")
    packed = client.get("/locales.js", headers={"Accept-Encoding": "gzip"})

    assert "Content-Encoding" not in plain.headers
    assert packed.headers["Content-Encoding"] == "gzip"
    assert gzip.decompress(packed.data) == plain.data
    assert len(packed.data) < len(plain.data) / 2

    unchanged = client.get(
        "/locales.js",
        headers={
            "Accept-Encoding": "gzip",
            "If-None-Match": packed.headers["ETag"],
        },
    )
    assert unchanged.status_code == 304
    assert unchanged.data == b""


def test_literal_key_calls_reference_the_catalog():
    english = _read_json(LOCALE_DIRECTORY / "en.json")
    keys = []
    for filename in (
        "case-template-editor.js",
        "auswertung.js",
        "index.js",
        "steuern.js",
        "k3.js",
        "lb15.js",
        "session.js",
        "simulieren.js",
    ):
        script = (JAVASCRIPT_DIRECTORY / filename).read_text(encoding="utf-8")
        keys.extend(re.findall(r'\bt\("([a-z][A-Za-z0-9.]+)"\)', script))
        keys.extend(re.findall(r'labelKey:\s*"([a-z][A-Za-z0-9.]+)"', script))
        keys.extend(
            re.findall(
                r'setTranslatedText\([^,]+,\s*"([a-z][A-Za-z0-9.]+)"',
                script,
            )
        )
        keys.extend(
            re.findall(
                r'"((?:[a-z][A-Za-z0-9]*\.){2}[A-Za-z0-9]+)"',
                script,
            )
        )

    assert keys
    assert all(key in english for key in keys)


def test_instructor_dynamic_messages_use_translation_keys():
    english = _read_json(LOCALE_DIRECTORY / "en.json")
    script = (JAVASCRIPT_DIRECTORY / "steuern.js").read_text(encoding="utf-8")
    calls = re.findall(
        r'\b(?:showToast|sendSimulationData)\(\s*(["\'])(.*?)\1',
        script,
        re.DOTALL,
    )

    assert calls
    for _, key in calls:
        assert re.fullmatch(r"[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*){2}", key)
        assert key in english


def test_template_picker_and_instructor_errors_do_not_use_legacy_translation():
    index_script = (JAVASCRIPT_DIRECTORY / "index.js").read_text(encoding="utf-8")
    editor_script = (JAVASCRIPT_DIRECTORY / "case-template-editor.js").read_text(
        encoding="utf-8"
    )
    instructor_script = (JAVASCRIPT_DIRECTORY / "steuern.js").read_text(
        encoding="utf-8"
    )

    assert "translateString" not in index_script
    assert "translateString" not in editor_script
    assert "alertRaw" not in instructor_script
    assert "showToastText" not in instructor_script


def test_translation_runtime_does_not_translate_source_strings():
    script = (JAVASCRIPT_DIRECTORY / "i18n.js").read_text(encoding="utf-8")

    assert "SOURCE_KEYS" not in script
    assert "PATTERNS" not in script
    assert "translateString" not in script
    assert "window.alert =" not in script
    assert "window.confirm =" not in script


def test_home_session_cards_use_keyed_status_and_time_messages():
    english = _read_json(LOCALE_DIRECTORY / "en.json")
    script = (JAVASCRIPT_DIRECTORY / "index.js").read_text(encoding="utf-8")
    keys = (
        "common.content.active",
        "common.content.waiting",
        "common.content.connected",
        "home.content.free",
        "home.content.interrupted",
        "home.content.instructorControls",
        "home.content.patientMonitor",
        "home.content.joinSimulation",
        "home.time.justNow",
        "home.time.oneMinuteAgo",
        "home.time.minutesAgo",
        "home.time.oneHourAgo",
        "home.time.hoursAgo",
        "home.time.oneDayAgo",
        "home.time.daysAgo",
    )

    assert all(key in english for key in keys)
    assert all(key in script for key in keys)
    assert 'window.addEventListener("taviq-language-change", renderSessions)' in script


def test_simulation_and_report_messages_use_translation_keys():
    english = _read_json(LOCALE_DIRECTORY / "en.json")
    simulation_script = (JAVASCRIPT_DIRECTORY / "simulieren.js").read_text(
        encoding="utf-8"
    )
    report_script = (JAVASCRIPT_DIRECTORY / "auswertung.js").read_text(
        encoding="utf-8"
    )

    assert 'showToast("Bitte' not in simulation_script
    assert 'statusText.textContent = "SIMULATION' not in simulation_script
    assert "finishStatus.textContent = error.message" not in report_script
    assert "report.content.endingScenario" in report_script
    assert "report.errors.anErrorOccurredWhileEndingTheSimulation" in report_script
    toast_keys = re.findall(
        r'\bshowToast\(\s*(["\'])([a-z][A-Za-z0-9.]*)\1',
        simulation_script,
    )
    assert toast_keys
    assert all(key in english for _, key in toast_keys)


def test_templates_reference_registered_locale_keys():
    english = _read_json(LOCALE_DIRECTORY / "en.json")
    template_directory = PROJECT_ROOT / "flask-server" / "templates"
    keys = []
    for filename in (
        "base.html",
        "auswertung.html",
        "index.html",
        "lizenzen.html",
        "simulieren.html",
        "steuern.html",
        "vorlage_erstellen.html",
        "impressum.html",
        "versionsverlauf.html",
        "lb15.html",
        "k3.html",
    ):
        template = (template_directory / filename).read_text(encoding="utf-8")
        keys.extend(
            re.findall(
                r'data-i18n-(?:key|title|aria-label|placeholder|alt)="([^"]+)"',
                template,
            )
        )
        keys.extend(re.findall(r"{% block title_key %}([^%]+){% endblock %}", template))
        if filename == "base.html":
            keys.extend(
                re.findall(
                    r'"((?:common)\.[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*){2})"',
                    template,
                )
            )
        if filename == "lizenzen.html":
            keys.extend(
                re.findall(
                    r'setTranslatedText\([^,]+,\s*"([a-z][A-Za-z0-9.]+)"',
                    template,
                )
            )
        if filename in ("lb15.html", "k3.html"):
            keys.extend(
                re.findall(
                    r'TaviqI18n\.(?:t|setText)\([^"\']*["\']([a-z][A-Za-z0-9.]+)["\']',
                    template,
                )
            )
        if filename in ("lb15.html", "k3.html"):
            keys.extend(
                re.findall(
                    r'data-i18n-key="(monitor\.(?:status|content|form)\.[^"]+)"',
                    template,
                )
            )
        if filename == "k3.html":
            assert 'data-i18n-key="monitor.form.k3PacerControlHint"' in template

    assert keys
    assert all(key in english for key in keys)


@pytest.mark.skipif(NODE is None, reason="Node.js is not installed.")
def test_browser_translation_api_uses_only_semantic_keys():
    data = {
        "locales": {
            language: _read_json(LOCALE_DIRECTORY / f"{language}.json")
            for language in ("en", "de")
        }
    }
    data["locales"]["en"]["test.interpolation.value"] = "Value: {count}"
    data["locales"]["de"]["test.interpolation.value"] = "Wert: {count}"
    script = r"""
const fs = require("fs");
const vm = require("vm");
const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
const keyedElement = {
    attributes: { "data-i18n-key": "common.content.cancel" },
    children: [],
    textContent: "Abbrechen",
    getAttribute(name) { return this.attributes[name] ?? null; },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name); },
    setAttribute(name, value) { this.attributes[name] = value; },
    removeAttribute(name) { delete this.attributes[name]; },
    closest: () => null
};
const keyedAttributeElement = {
    attributes: { "data-i18n-title": "common.content.cancel" },
    children: [],
    textContent: "",
    title: "",
    getAttribute(name) { return this.attributes[name] ?? null; },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name); },
    setAttribute(name, value) { this.attributes[name] = value; this[name] = value; },
    closest: () => null
};
const unkeyedElement = {
    attributes: {},
    children: [],
    textContent: "Simulation steuern",
    getAttribute(name) { return this.attributes[name] ?? null; },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name); },
    setAttribute(name, value) { this.attributes[name] = value; },
    closest: () => null
};
const body = {
    nodeType: 1,
    children: [],
    getAttribute: () => null,
    hasAttribute: () => false,
    setAttribute: () => {},
    closest: () => null,
    querySelectorAll: () => [keyedElement, keyedAttributeElement, unkeyedElement]
};
const document = {
    title: "Taviq – Patientensimulation",
    body,
    documentElement: { dataset: {}, setAttribute: () => {}, querySelectorAll: () => [] },
    querySelector: () => titleElement,
    getElementById: () => ({ textContent: JSON.stringify(data) }),
    createTreeWalker: () => ({ nextNode: () => null })
};
let titleElement = null;
let language = "en";
const storage = {
    getItem: key => key === "taviq_language" ? language : null,
    setItem: (key, value) => { if (key === "taviq_language") language = value; },
    removeItem: () => {}
};
const alerts = [];
const window = {
    TaviqI18nData: data,
    localStorage: storage,
    sessionStorage: storage,
    addEventListener: () => {},
    dispatchEvent: () => {},
    alert: message => alerts.push(message),
    confirm: () => true
};
class MutationObserver { observe() {} }
const context = {
    document, window, MutationObserver,
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    NodeFilter: { SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
    CustomEvent: class CustomEvent {},
    console
};
vm.runInNewContext(fs.readFileSync(process.argv[2], "utf8"), context);
const api = window.TaviqI18n;
if (api.t("common.content.cancel") !== "Cancel") throw new Error("key lookup failed");
if (api.t("test.interpolation.value", { count: 3 }) !== "Value: 3") throw new Error("interpolation failed");
if ("translateString" in api || "sourceKeys" in data) throw new Error("legacy translation API is still exposed");
window.alert("Simulation steuern");
if (alerts[0] !== "Simulation steuern") throw new Error("browser alerts must not translate source text");
if (document.title !== "Taviq – Patientensimulation") throw new Error("unkeyed document title was changed");
if (keyedElement.textContent !== "Cancel") throw new Error("keyed DOM translation failed");
if (keyedAttributeElement.title !== "Cancel") throw new Error("keyed attribute translation failed");
if (unkeyedElement.textContent !== "Simulation steuern") throw new Error("unkeyed DOM text was changed");
titleElement = {
    attributes: { "data-i18n-key": "common.content.simulationReportTaviqLb15" },
    children: [],
    textContent: "Simulationsauswertung | Taviq LB15",
    getAttribute(name) { return this.attributes[name] ?? null; },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name); },
    setAttribute(name, value) { this.attributes[name] = value; },
    closest: () => null
};
api.translatePage();
if (titleElement.textContent !== "Simulation report | Taviq LB15") throw new Error("keyed document title failed");
api.setText(keyedElement, "test.interpolation.value", { count: 3 });
if (keyedElement.textContent !== "Value: 3") throw new Error("keyed DOM interpolation failed");
api.setLanguage("de");
if (titleElement.textContent !== "Simulationsauswertung | Taviq LB15") throw new Error("keyed document title language switch failed");
if (keyedElement.textContent !== "Wert: 3") throw new Error("keyed DOM language switch failed");
if (keyedAttributeElement.title !== "Abbrechen") throw new Error("keyed attribute language switch failed");
"""
    with tempfile.TemporaryDirectory() as temporary_directory:
        payload_path = Path(temporary_directory) / "i18n-data.json"
        payload_path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        result = subprocess.run(
            [
                NODE,
                "-e",
                script,
                str(payload_path),
                str(JAVASCRIPT_DIRECTORY / "i18n.js"),
            ],
            capture_output=True,
            text=True,
            check=False,
        )

    assert result.returncode == 0, result.stderr or result.stdout
