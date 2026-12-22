from flask import Flask, render_template, jsonify, request, send_file, redirect
from flask_socketio import SocketIO, join_room
from datetime import datetime, timezone
from threading import Lock
from uuid import uuid4
from copy import deepcopy
import base64
import binascii
import gzip
import hashlib
import json
import math
import os
import re
import secrets
import shutil
import socket
import sys
import time
from ipaddress import ip_address
from pathlib import Path
from urllib.parse import urlsplit
from io import BytesIO
from PIL import Image, UnidentifiedImageError
import qrcode

# Ressourcenpfade funktionieren sowohl im Quellprojekt als auch im PyInstaller-Onefile-Build.
if getattr(sys, "frozen", False):
    TAVIQ_SERVER_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent)) / "flask-server"
else:
    TAVIQ_SERVER_DIR = Path(__file__).resolve().parent

app = Flask(
    __name__,
    template_folder=str(TAVIQ_SERVER_DIR / "templates"),
    static_folder=str(TAVIQ_SERVER_DIR / "static"),
)
# TAVIQ hält Sitzungen nur im Arbeitsspeicher; ein Schlüssel pro Start genügt.
app.config["SECRET_KEY"] = secrets.token_hex(32)


def load_translation_catalogs():
    catalogs = {}
    for language in ("en", "de"):
        locale_path = TAVIQ_SERVER_DIR / "static" / "locales" / f"{language}.json"
        with locale_path.open(encoding="utf-8") as locale_file:
            catalogs[language] = json.load(locale_file)

    if catalogs["en"].keys() != catalogs["de"].keys():
        raise RuntimeError("Translation catalogs must contain the same keys.")
    return catalogs


TAVIQ_TRANSLATIONS = load_translation_catalogs()


# Die Kataloge ändern sich zur Laufzeit nicht: einmal serialisieren und komprimieren.
LOCALES_SCRIPT = "window.TaviqI18nData = {};\n".format(
    json.dumps({"locales": TAVIQ_TRANSLATIONS}, ensure_ascii=False)
).encode("utf-8")
LOCALES_SCRIPT_GZIP = gzip.compress(LOCALES_SCRIPT, mtime=0)
LOCALES_ETAG = hashlib.sha256(LOCALES_SCRIPT).hexdigest()


@app.route("/locales.js")
def taviq_i18n_data():
    use_gzip = request.accept_encodings["gzip"] > 0
    response = app.response_class(
        LOCALES_SCRIPT_GZIP if use_gzip else LOCALES_SCRIPT,
        mimetype="application/javascript",
        # Zwischenspeichern erlaubt, aber bei jedem Aufruf per ETag prüfen.
        headers={"Cache-Control": "no-cache", "Vary": "Accept-Encoding"},
    )
    if use_gzip:
        response.headers["Content-Encoding"] = "gzip"
    response.set_etag(f"{LOCALES_ETAG}-gzip" if use_gzip else LOCALES_ETAG)
    return response.make_conditional(request)


if getattr(sys, "frozen", False):
    executable_dir = Path(sys.executable).resolve().parent
    if sys.platform == "darwin":
        app_bundle = next(
            (parent for parent in executable_dir.parents if parent.suffix == ".app"),
            None,
        )
        if app_bundle:
            executable_dir = app_bundle.parent
    TAVIQ_APP_DIR = executable_dir
else:
    TAVIQ_APP_DIR = TAVIQ_SERVER_DIR.parent
CASE_TEMPLATE_DIR = TAVIQ_APP_DIR / "Blueprints"
LEGACY_CASE_TEMPLATE_DIR = TAVIQ_APP_DIR / "fallvorlagen"
app.config["CASE_TEMPLATE_DIR"] = str(CASE_TEMPLATE_DIR)
app.config["LEGACY_CASE_TEMPLATE_DIR"] = str(LEGACY_CASE_TEMPLATE_DIR)
# Greift auch bei Anfragen ohne Content-Length. Größer als das Vorlagenlimit,
# damit dessen eigene Prüfung weiterhin die verständlichere Meldung liefert.
app.config["MAX_CONTENT_LENGTH"] = 4 * 1024 * 1024

# Ohne cors_allowed_origins akzeptiert Socket.IO nur denselben Ursprung.
socketio = SocketIO(app, async_mode="threading")


@app.after_request
def set_security_headers(response):
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "same-origin")
    return response


def read_json_object():
    """Liest den JSON-Body; alles außer einem Objekt gilt als leer."""
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


# =========================================
# SITZUNGSVERWALTUNG
# =========================================

sessions = {}
sessions_lock = Lock()
socket_clients = {}

ROLE_TIMEOUT = 150  # Monitor meldet sich alle 60 s; großzügiger iPad-Hintergrundpuffer
# Eine unterbrochene Rolle bleibt reserviert, bis der Dozent sie freigibt.
PAGER_DURATION = 30
MAX_ECG_RECORDS = 100
MAX_SESSION_EVENTS = 5000
CASE_TEMPLATE_MAX_BYTES = 2 * 1024 * 1024
CASE_TEMPLATE_MAX_COVER_BYTES = 1024 * 1024
CASE_TEMPLATE_PATHOLOGIES = {
    "pAtrial",
    "pPulmonale",
    "af",
    "flutter",
    "electricalAlternans",
    "stAnterior",
    "stPosterior",
    "stDepression",
    "hypokalemia",
    "hyperkalemia",
}
CASE_TEMPLATE_RESUS_RHYTHMS = {
    "NONE",
    "VF_LOW",
    "VF",
    "PVT",
    "TORSADES",
    "P_ASYSTOLE",
    "ASYSTOLE",
}
DEFAULT_CASE_TEMPLATE = {
    "name": "Atemnot",
    "beschreibung": "Zunehmende Atemnot, Patient ansprechbar.",
    "startwerte": {
        "puls": 118,
        "blutdruck": "145/85",
        "atemfrequenz": 30,
        "etco2": 48,
        "spo2": 88,
    },
    "ekg": {
        "ableitung": 6,
        "pathologien": ["af"],
        "reanimationsrhythmus": "NONE",
    },
    "alarm": {
        "stichwort": "Atemnot",
        "kurzinformation": "Patient mit zunehmender Atemnot.",
        "einsatzadresse": "Musterstraße 1, Musterstadt",
    },
}


def current_time():
    return time.time()


CLOSED_SESSION_RETENTION = 10 * 60  # Zeit für wiederholte Abschlussanfragen


def cleanup_sessions():
    """Rollen werden bei Heartbeat-Ausfall NICHT freigegeben.

    Die Rolle bleibt reserviert, damit ein kurzzeitig pausierter Browser
    (insbesondere iPadOS) sie nach der Rückkehr mit demselben Token
    wiederverwenden kann. Die Freigabe erfolgt bewusst durch den Dozenten.

    Endgültig geschlossene Sitzungen werden nach einer Schonfrist entfernt,
    damit Verlauf und EKG-Aufzeichnungen nicht dauerhaft Speicher belegen.
    Sie sind ohnehin nicht mehr gelistet, daher bleibt der Rückgabewert False.
    """
    now = current_time()
    with sessions_lock:
        for session_id, session in list(sessions.items()):
            if not session.get("closed"):
                continue
            closed_at = session.setdefault("closed_at", now)
            if now - closed_at > CLOSED_SESSION_RETENTION:
                del sessions[session_id]
    return False


def session_to_dict(session):
    now = current_time()

    def role_connected(role):
        connection = session["roles"].get(role)
        if not connection:
            return False
        age = max(0, now - connection.get("last_seen", 0))
        return age <= ROLE_TIMEOUT

    return {
        "id": session["id"],
        "name": session["name"],
        "description": session["description"],
        "monitor_type": session.get("monitor_type", "lb15"),
        "created_at": session["created_at"],
        "instructor": session["roles"]["instructor"] is not None,
        "monitor": session["roles"]["monitor"] is not None,
        "instructor_connected": role_connected("instructor"),
        "monitor_connected": role_connected("monitor")
    }


def get_socket_room(session_id):
    return f"simulation_{session_id}"


def append_session_event(session, event):
    events = session.setdefault("instructor_events", [])
    events.append(event)
    del events[:-MAX_SESSION_EVENTS]


def merge_simulation_state(old_state, new_state):
    """
    Führt neue Simulationsdaten mit dem bisher gespeicherten Stand zusammen.

    Dadurch bleiben bereits gespeicherte Einstellungen erhalten,
    wenn ein Update nur einzelne Werte enthält.
    """

    if not isinstance(old_state, dict):
        old_state = {}

    if not isinstance(new_state, dict):
        return deepcopy(old_state)

    result = deepcopy(old_state)

    for key, value in new_state.items():
        if isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = merge_simulation_state(result[key], value)
        else:
            result[key] = deepcopy(value)

    return result


class CaseTemplateError(ValueError):
    """Einzelne Fallvorlage kann nicht sicher gelesen oder verwendet werden."""

    def __init__(self, message, code="invalid_template"):
        super().__init__(message)
        self.code = code


def _decode_case_template_cover(value):
    if value is None:
        return None
    if not isinstance(value, str):
        raise CaseTemplateError("„cover_image“ muss ein eingebettetes JPEG-, PNG- oder WebP-Bild sein.")

    match = re.fullmatch(
        r"data:image/(jpeg|png|webp);base64,([A-Za-z0-9+/]*={0,2})",
        value,
    )
    if not match:
        raise CaseTemplateError("Das Albumfoto muss ein eingebettetes JPEG-, PNG- oder WebP-Bild sein.")

    mime_type, encoded = match.groups()
    max_encoded_length = 4 * ((CASE_TEMPLATE_MAX_COVER_BYTES + 2) // 3)
    if len(encoded) > max_encoded_length:
        raise CaseTemplateError("Das Albumfoto darf höchstens 1 MB groß sein.")
    try:
        image_bytes = base64.b64decode(encoded, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise CaseTemplateError("Das Albumfoto enthält ungültige Bilddaten.") from exc

    if not image_bytes or len(image_bytes) > CASE_TEMPLATE_MAX_COVER_BYTES:
        raise CaseTemplateError("Das Albumfoto darf höchstens 1 MB groß sein.")

    signatures = {
        "jpeg": image_bytes.startswith(b"\xff\xd8\xff"),
        "png": image_bytes.startswith(b"\x89PNG\r\n\x1a\n"),
        "webp": len(image_bytes) >= 12 and image_bytes[:4] == b"RIFF" and image_bytes[8:12] == b"WEBP",
    }
    if not signatures[mime_type]:
        raise CaseTemplateError("Der Bildtyp stimmt nicht mit dem Dateiinhalt überein.")

    expected_format = {"jpeg": "JPEG", "png": "PNG", "webp": "WEBP"}[mime_type]
    try:
        with Image.open(BytesIO(image_bytes)) as image:
            if image.format != expected_format:
                raise CaseTemplateError("Der Bildtyp stimmt nicht mit dem Dateiinhalt überein.")
            if (
                image.width > 8192
                or image.height > 8192
                or image.width * image.height > 16_000_000
            ):
                raise CaseTemplateError("Die Bildabmessungen werden nicht unterstützt.")
            image.verify()
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError) as exc:
        raise CaseTemplateError("Das Albumfoto enthält keine gültige Bilddatei.") from exc

    return mime_type, image_bytes


def _read_case_template_source(path):
    if path.is_symlink() or not path.is_file():
        raise CaseTemplateError("Die Vorlagendatei ist nicht verfügbar.")

    try:
        if path.stat().st_size > CASE_TEMPLATE_MAX_BYTES:
            raise CaseTemplateError("Die Vorlagendatei ist zu groß (maximal 2 MB).")
        raw = json.loads(path.read_text(encoding="utf-8"))
    except UnicodeDecodeError as exc:
        raise CaseTemplateError("Die Datei muss UTF-8-kodiert sein.") from exc
    except json.JSONDecodeError as exc:
        raise CaseTemplateError("Die Datei enthält kein gültiges JSON.") from exc
    except OSError as exc:
        raise CaseTemplateError("Die Vorlagendatei konnte nicht gelesen werden.") from exc

    return raw


def _read_case_template(path):
    return _normalize_case_template(_read_case_template_source(path), path.name)


def _normalize_case_template(raw, template_id):
    if not isinstance(raw, dict):
        raise CaseTemplateError("Die oberste JSON-Ebene muss ein Objekt sein.")

    allowed_fields = {"name", "beschreibung", "startwerte", "ekg", "alarm", "cover_image"}
    unknown_fields = set(raw) - allowed_fields
    if unknown_fields:
        raise CaseTemplateError(
            "Unbekannte Felder: " + ", ".join(sorted(str(field) for field in unknown_fields))
        )

    name = raw.get("name")
    description = raw.get("beschreibung", "")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > 60:
        raise CaseTemplateError("„name“ muss ausgefüllt sein und darf höchstens 60 Zeichen haben.")
    if not isinstance(description, str) or len(description.strip()) > 250:
        raise CaseTemplateError("„beschreibung“ darf höchstens 250 Zeichen haben.")
    cover = _decode_case_template_cover(raw.get("cover_image"))

    state = {}
    start_values = raw.get("startwerte", {})
    if not isinstance(start_values, dict):
        raise CaseTemplateError("„startwerte“ muss ein JSON-Objekt sein.")
    vital_fields = {
        "puls": ("hr", 0, 250),
        "atemfrequenz": ("af", 0, 60),
        "etco2": ("co2", 0, 100),
        "spo2": ("spo2", 0, 100),
    }
    unknown_vitals = set(start_values) - {*vital_fields, "blutdruck"}
    if unknown_vitals:
        raise CaseTemplateError(
            "Unbekannte Startwerte: "
            + ", ".join(sorted(str(field) for field in unknown_vitals))
        )

    state_vitals = {}
    for template_field, (state_field, minimum, maximum) in vital_fields.items():
        if template_field not in start_values:
            continue
        value = start_values[template_field]
        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not minimum <= value <= maximum
            or not math.isfinite(value)
        ):
            raise CaseTemplateError(
                f"„startwerte.{template_field}“ muss eine Zahl zwischen {minimum} und {maximum} sein."
            )
        state_vitals[state_field] = {
            "current": value,
            "target": value,
            "enabled": False,
        }

    if "blutdruck" in start_values:
        blood_pressure = start_values["blutdruck"]
        if not isinstance(blood_pressure, str) or "/" not in blood_pressure:
            raise CaseTemplateError(
                "„startwerte.blutdruck“ muss im Format „120/80“ stehen.",
                code="invalid_blood_pressure",
            )
        systolic_text, diastolic_text = blood_pressure.split("/", 1)
        if not systolic_text.strip().isdigit() or not diastolic_text.strip().isdigit():
            raise CaseTemplateError(
                "„startwerte.blutdruck“ muss im Format „120/80“ stehen.",
                code="invalid_blood_pressure",
            )
        systolic = int(systolic_text.strip())
        diastolic = int(diastolic_text.strip())
        if not 0 <= systolic <= 250 or not 0 <= diastolic <= 150:
            raise CaseTemplateError(
                "Der Blutdruck muss innerhalb der einstellbaren Werte liegen.",
                code="invalid_blood_pressure",
            )
        if systolic - diastolic < 20:
            raise CaseTemplateError(
                "Der systolische Blutdruck muss mindestens 20 mmHg höher sein.",
                code="invalid_blood_pressure",
            )
        state_vitals["bp"] = {
            "currentSystolic": systolic,
            "currentDiastolic": diastolic,
            "targetSystolic": systolic,
            "targetDiastolic": diastolic,
            "enabled": False,
        }
    if state_vitals:
        state["vitals"] = state_vitals

    ecg = raw.get("ekg")
    if ecg is not None:
        if not isinstance(ecg, dict):
            raise CaseTemplateError("„ekg“ muss ein JSON-Objekt sein.")
        unknown_ecg = set(ecg) - {"ableitung", "pathologien", "reanimationsrhythmus"}
        if unknown_ecg:
            raise CaseTemplateError(
                "Unbekannte EKG-Felder: "
                + ", ".join(sorted(str(field) for field in unknown_ecg))
            )

        ecg_state = {}
        lead_count = ecg.get("ableitung")
        if lead_count is not None:
            if not isinstance(lead_count, int) or lead_count not in (6, 12):
                raise CaseTemplateError("„ekg.ableitung“ muss 6 oder 12 sein.")
            state["ecgMode"] = lead_count

        selected_pathologies = ecg.get("pathologien", [])
        if (
            not isinstance(selected_pathologies, list)
            or any(
                not isinstance(pathology, str)
                or pathology not in CASE_TEMPLATE_PATHOLOGIES
                for pathology in selected_pathologies
            )
        ):
            raise CaseTemplateError("„ekg.pathologien“ enthält einen unbekannten EKG-Code.")
        ecg_state["selected"] = list(dict.fromkeys(selected_pathologies))

        resus_rhythm = ecg.get("reanimationsrhythmus", "NONE")
        if (
            not isinstance(resus_rhythm, str)
            or resus_rhythm not in CASE_TEMPLATE_RESUS_RHYTHMS
        ):
            raise CaseTemplateError("„ekg.reanimationsrhythmus“ enthält einen unbekannten Rhythmus.")
        ecg_state["rhythm"] = None if resus_rhythm == "NONE" else resus_rhythm
        state["ecgPathologies"] = ecg_state

    alarm = raw.get("alarm")
    if alarm is not None:
        if not isinstance(alarm, dict):
            raise CaseTemplateError("„alarm“ muss ein JSON-Objekt sein.")
        unknown_alarm = set(alarm) - {"stichwort", "kurzinformation", "einsatzadresse"}
        if unknown_alarm:
            raise CaseTemplateError(
                "Unbekannte Alarmfelder: "
                + ", ".join(sorted(str(field) for field in unknown_alarm))
            )
        alarm_limits = {"stichwort": 120, "kurzinformation": 1000, "einsatzadresse": 200}
        clean_alarm = {}
        for field, limit in alarm_limits.items():
            value = alarm.get(field, "")
            if not isinstance(value, str) or len(value.strip()) > limit:
                raise CaseTemplateError(f"„alarm.{field}“ ist ungültig oder zu lang.")
            clean_alarm[field] = value.strip()
        state["alarm"] = {
            "keyword": clean_alarm["stichwort"],
            "info": clean_alarm["kurzinformation"],
            "address": clean_alarm["einsatzadresse"],
        }

    return {
        "id": template_id,
        "name": name.strip(),
        "description": description.strip(),
        "initial_state": state,
        "cover_image": raw.get("cover_image"),
        "cover_mime_type": cover[0] if cover else None,
    }


def _case_template_path(template_id):
    if (
        not isinstance(template_id, str)
        or Path(template_id).name != template_id
        or Path(template_id).suffix.lower() != ".bp"
    ):
        raise CaseTemplateError("Ungültige Fallvorlagen-Auswahl.")

    directory = Path(app.config["CASE_TEMPLATE_DIR"])
    path = directory / template_id
    if path.resolve().parent != directory.resolve():
        raise CaseTemplateError("Ungültige Fallvorlagen-Auswahl.")
    return path


def get_case_template_by_id(template_id):
    path = _case_template_path(template_id)
    try:
        return _read_case_template(path)
    except FileNotFoundError as exc:
        raise CaseTemplateError(
            "Die ausgewählte Fallvorlage wurde nicht gefunden.",
            code="template_not_found",
        ) from exc


def ensure_case_template_directory(directory=None, legacy_directory=None):
    directory = Path(directory or app.config["CASE_TEMPLATE_DIR"])
    directory_created = not directory.exists()
    if directory_created:
        directory.mkdir(parents=True)
    elif not directory.is_dir():
        raise NotADirectoryError(f"Blueprints-Pfad ist kein Ordner: {directory}")

    if legacy_directory is None:
        legacy_directory = app.config.get("LEGACY_CASE_TEMPLATE_DIR")
    if legacy_directory:
        legacy_directory = Path(legacy_directory)
        if legacy_directory.is_dir():
            for old_template in legacy_directory.iterdir():
                if (
                    old_template.suffix.lower() == ".bp"
                    and not old_template.is_symlink()
                    and old_template.is_file()
                ):
                    new_template = directory / old_template.name
                    if new_template.exists() or new_template.is_symlink():
                        new_template = directory / f"{old_template.stem}-legacy{old_template.suffix}"
                        if new_template.exists() or new_template.is_symlink():
                            continue
                    shutil.copy2(old_template, new_template)

    if directory_created:
        sample_path = directory / "Atemnot.bp"
        if sample_path.is_symlink():
            raise OSError(f"Die Beispieldatei darf kein Symlink sein: {sample_path}")
        if not sample_path.exists():
            sample_path.write_text(
                json.dumps(DEFAULT_CASE_TEMPLATE, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
    return directory_created


ensure_case_template_directory()


# =========================================
# PAGER: STATUS VERWALTEN
# =========================================

def get_pager_state(session):
    """Liefert den aktuellen Pager- und Simulationsstatus."""

    pager = session["pager"]

    return {
        "phase": pager["phase"],
        "message": pager["message"],
        "duration": PAGER_DURATION,
        "timer_started_at": session["timer_started_at"]
    }


def broadcast_pager_state(session_id):
    """Liest und sendet den Pagerstatus atomar in Sitzungsreihenfolge."""

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return

        state = get_pager_state(session)
        socketio.emit(
            "pager_state",
            state,
            to=get_socket_room(session_id)
        )


def pager_timeout(session_id, alert_id):
    """Beendet das Piepsen nach 30 Sekunden."""

    socketio.sleep(PAGER_DURATION)

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return

        pager = session["pager"]

        if (
            pager["phase"] == "alerting"
            and pager["alert_id"] == alert_id
        ):
            pager["phase"] = "message"

    broadcast_pager_state(session_id)

    print(f"Pager-Zeit abgelaufen: {session_id}")


# =========================================
# STARTSEITE
# =========================================

@app.route("/")
def index():
    return render_template(
        "index.html",
        can_manage_blueprints=is_local_request(),
    )


@app.route("/vorlagen/neu")
def create_case_template_page():
    if not is_local_request():
        return "Fallvorlagen können nur auf dem TAVIQ-Rechner erstellt werden.", 403
    return render_template("vorlage_erstellen.html")


@app.route("/impressum")
def impressum():
    return render_template("impressum.html")


@app.route("/versionsverlauf")
def versionsverlauf():
    return render_template("versionsverlauf.html")


@app.route("/lizenzen")
def lizenzen():
    """Zeigt die beim Build erfassten Lizenzen der Python-Abhängigkeiten."""
    return render_template("lizenzen.html")


def get_server_port():
    """Liefert den vom Desktop-Launcher gewählten Port (Fallback: 5000)."""
    try:
        port = int(os.environ.get("TAVIQ_PORT", "5000"))
        return port if 1 <= port <= 65535 else 5000
    except (TypeError, ValueError):
        return 5000


def get_lan_ip():
    """Ermittelt die IPv4-Adresse, über die andere Geräte den PC erreichen."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        probe.connect(("192.0.2.1", 80))
        return probe.getsockname()[0]
    except OSError:
        return "Nicht ermittelbar"
    finally:
        probe.close()


def is_trusted_host():
    """Schützt lokale Verwaltungsfunktionen vor DNS-Rebinding.

    Erlaubt sind IP-Adressen, localhost und der Name dieses Rechners. Fremde
    Domains, die auf 127.0.0.1 zeigen, werden abgelehnt.
    """
    try:
        hostname = (urlsplit(f"//{request.host}").hostname or "").rstrip(".").lower()
    except ValueError:
        return False
    try:
        ip_address(hostname)
        return True
    except ValueError:
        pass
    machine = socket.gethostname().rstrip(".").lower()
    short_name = machine.split(".", 1)[0]
    return hostname in {"localhost", machine, short_name, f"{short_name}.local"}


def is_local_request():
    if not is_trusted_host():
        return False
    remote_address = request.remote_addr
    if not remote_address:
        return False
    try:
        address = ip_address(remote_address)
    except ValueError:
        return False

    mapped_address = getattr(address, "ipv4_mapped", None)
    if address.is_loopback or (mapped_address and mapped_address.is_loopback):
        return True
    return address.version == 4 and remote_address == get_lan_ip()


def _case_template_filename(name):
    filename = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "-", name)
    filename = re.sub(r"\s+", "-", filename.strip()).strip(" .-_")
    if not filename:
        filename = "Fallvorlage"
    if filename.split(".", 1)[0].upper() in {
        "CON", "PRN", "AUX", "NUL",
        *(f"COM{index}" for index in range(1, 10)),
        *(f"LPT{index}" for index in range(1, 10)),
    }:
        filename = f"Fallvorlage-{filename}"
    return f"{filename[:60].rstrip(' .-_')}.bp"


@app.route("/api/server-info")
def server_info():
    lan_ip = get_lan_ip()
    port = get_server_port()
    return jsonify({
        "lan_ip": lan_ip,
        "port": port,
        "url": f"http://{lan_ip}:{port}"
    })


@app.route("/api/server-qr-code")
def server_qr_code():
    """Erzeugt den QR-Code serverseitig; benötigt keine externe JavaScript-Bibliothek."""
    server_url = f"http://{get_lan_ip()}:{get_server_port()}"
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=8,
        border=3,
    )
    qr.add_data(server_url)
    qr.make(fit=True)
    image = qr.make_image(fill_color="#172b38", back_color="white")
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    buffer.seek(0)
    return send_file(buffer, mimetype="image/png", max_age=0)


# =========================================
# API: SITZUNGEN ABRUFEN
# =========================================

@app.route("/api/sessions", methods=["GET"])
def get_sessions():
    changed = cleanup_sessions()

    with sessions_lock:
        result = [
            session_to_dict(session)
            for session in sessions.values()
            if not session.get("closed")
        ]

    if changed:
        socketio.emit("sessions_changed")

    return jsonify(result)


@app.route("/api/case-templates", methods=["GET"])
def get_case_templates():
    directory = Path(app.config["CASE_TEMPLATE_DIR"])
    if not directory.exists():
        return jsonify({"templates": [], "errors": []})
    if not directory.is_dir():
        return jsonify({"error": "Der Fallvorlagen-Pfad ist kein Ordner."}), 500

    templates = []
    errors = []
    try:
        paths = sorted(
            (
                path for path in directory.iterdir()
                if path.suffix.lower() == ".bp" and not path.name.startswith(".")
            ),
            key=lambda path: path.name.casefold(),
        )
    except OSError:
        app.logger.exception("Fallvorlagen-Ordner konnte nicht gelesen werden.")
        return jsonify({"error": "Der Fallvorlagen-Ordner konnte nicht gelesen werden."}), 500

    for path in paths:
        try:
            template = _read_case_template(path)
            templates.append({
                key: template[key]
                for key in ("id", "name", "description")
            })
            templates[-1]["has_cover"] = template["cover_mime_type"] is not None
        except CaseTemplateError as exc:
            errors.append({"file": path.name, "error": str(exc)})

    return jsonify({"templates": templates, "errors": errors})


@app.route("/api/case-templates/<template_id>/cover")
def get_case_template_cover(template_id):
    try:
        path = _case_template_path(template_id)
    except CaseTemplateError as exc:
        return jsonify({"error": str(exc)}), 400

    try:
        template = _read_case_template(path)
    except CaseTemplateError as exc:
        if not path.exists():
            return jsonify({"error": "Die Fallvorlage wurde nicht gefunden."}), 404
        return jsonify({"error": str(exc)}), 400

    cover = _decode_case_template_cover(template["cover_image"])
    if not cover:
        return jsonify({"error": "Für diese Fallvorlage ist kein Albumfoto gespeichert."}), 404

    mime_type, image_bytes = cover
    response = send_file(BytesIO(image_bytes), mimetype=f"image/{mime_type}", max_age=0)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.route("/api/case-templates", methods=["POST"])
def save_case_template():
    if not is_local_request():
        return jsonify({
            "error": "Fallvorlagen können nur auf dem TAVIQ-Rechner erstellt werden.",
            "error_code": "local_machine_only",
        }), 403
    if request.content_length and request.content_length > CASE_TEMPLATE_MAX_BYTES:
        return jsonify({
            "error": "Die Fallvorlage ist zu groß (maximal 2 MB).",
            "error_code": "template_too_large",
        }), 413

    template_data = request.get_json(silent=True)
    if not isinstance(template_data, dict):
        return jsonify({
            "error": "Die Vorlagendaten müssen ein JSON-Objekt sein.",
            "error_code": "invalid_request",
        }), 400
    try:
        template = _normalize_case_template(template_data, "")
    except CaseTemplateError as exc:
        return jsonify({"error": str(exc), "error_code": exc.code}), 400

    filename = _case_template_filename(template["name"])
    try:
        content = (
            json.dumps(template_data, ensure_ascii=False, indent=2) + "\n"
        ).encode("utf-8")
    except UnicodeEncodeError:
        return jsonify({
            "error": "Die Vorlagendaten enthalten ungültige Textzeichen.",
            "error_code": "invalid_request",
        }), 400
    if len(content) > CASE_TEMPLATE_MAX_BYTES:
        return jsonify({
            "error": "Die Fallvorlage ist zu groß (maximal 2 MB).",
            "error_code": "template_too_large",
        }), 413

    directory = Path(app.config["CASE_TEMPLATE_DIR"])
    try:
        ensure_case_template_directory(directory)
        with (directory / filename).open("xb") as template_file:
            template_file.write(content)
    except FileExistsError:
        return jsonify({
            "error": "Eine Vorlage mit diesem Dateinamen existiert bereits.",
            "error_code": "duplicate_filename",
        }), 409
    except OSError:
        app.logger.exception("Fallvorlage konnte nicht gespeichert werden.")
        return jsonify({
            "error": "Die Fallvorlage konnte nicht gespeichert werden.",
            "error_code": "storage_failure",
        }), 500

    return jsonify({
        "template": {
            "id": filename,
            "name": template["name"],
            "description": template["description"],
        }
    }), 201


@app.route("/api/case-templates/<template_id>", methods=["GET", "PUT", "DELETE"])
def manage_case_template(template_id):
    if not is_local_request():
        return jsonify({
            "error": "Fallvorlagen können nur auf dem TAVIQ-Rechner verwaltet werden.",
            "error_code": "local_machine_only",
        }), 403
    try:
        path = _case_template_path(template_id)
    except CaseTemplateError as exc:
        return jsonify({"error": str(exc), "error_code": exc.code}), 400

    if request.method == "GET":
        try:
            template_data = _read_case_template_source(path)
            _normalize_case_template(template_data, path.name)
        except CaseTemplateError as exc:
            if not path.exists():
                return jsonify({
                    "error": "Die Fallvorlage wurde nicht gefunden.",
                    "error_code": "template_not_found",
                }), 404
            return jsonify({"error": str(exc), "error_code": exc.code}), 400
        return jsonify({"template": template_data})

    if request.method == "DELETE":
        if path.is_symlink() or not path.is_file():
            return jsonify({"error": "Die Fallvorlage wurde nicht gefunden."}), 404
        try:
            path.unlink()
        except OSError:
            app.logger.exception("Fallvorlage konnte nicht gelöscht werden.")
            return jsonify({"error": "Die Fallvorlage konnte nicht gelöscht werden."}), 500
        return jsonify({"success": True, "deleted": template_id})

    if request.content_length and request.content_length > CASE_TEMPLATE_MAX_BYTES:
        return jsonify({
            "error": "Die Fallvorlage ist zu groß (maximal 2 MB).",
            "error_code": "template_too_large",
        }), 413

    template_data = request.get_json(silent=True)
    if not isinstance(template_data, dict):
        return jsonify({
            "error": "Die Vorlagendaten müssen ein JSON-Objekt sein.",
            "error_code": "invalid_request",
        }), 400
    try:
        template = _normalize_case_template(template_data, template_id)
    except CaseTemplateError as exc:
        return jsonify({"error": str(exc), "error_code": exc.code}), 400
    try:
        content = (
            json.dumps(template_data, ensure_ascii=False, indent=2) + "\n"
        ).encode("utf-8")
    except UnicodeEncodeError:
        return jsonify({
            "error": "Die Vorlagendaten enthalten ungültige Textzeichen.",
            "error_code": "invalid_request",
        }), 400
    if len(content) > CASE_TEMPLATE_MAX_BYTES:
        return jsonify({
            "error": "Die Fallvorlage ist zu groß (maximal 2 MB).",
            "error_code": "template_too_large",
        }), 413
    if path.is_symlink() or not path.is_file():
        return jsonify({
            "error": "Die Fallvorlage wurde nicht gefunden.",
            "error_code": "template_not_found",
        }), 404

    temporary_path = path.with_name(f".{path.name}.{uuid4().hex}.tmp")
    try:
        with temporary_path.open("xb") as temporary_file:
            temporary_file.write(content)
        os.replace(temporary_path, path)
    except OSError:
        app.logger.exception("Fallvorlage konnte nicht aktualisiert werden.")
        return jsonify({
            "error": "Die Fallvorlage konnte nicht aktualisiert werden.",
            "error_code": "storage_failure",
        }), 500
    finally:
        if temporary_path.exists():
            try:
                temporary_path.unlink()
            except OSError:
                app.logger.exception("Temporäre Fallvorlage konnte nicht entfernt werden.")

    return jsonify({
        "template": {
            "id": template_id,
            "name": template["name"],
            "description": template["description"],
        }
    })


# =========================================
# API: SITZUNG ERSTELLEN
# =========================================

@app.route("/api/sessions", methods=["POST"])
def create_session():
    data = read_json_object()

    name = str(data.get("name", "")).strip()
    description = str(data.get("description", "")).strip()
    monitor_type = str(data.get("monitor_type", "lb15")).strip().lower()
    initial_state = {
        "spo2SensorConnected": False,
        "visibility": {
            "vitals": {
                "hr": False,
                "bp": False,
                "af": False,
                "co2": False,
                "spo2": False,
            },
            "curves": {
                "ecg": False,
                "spo2": False,
                "co2": False,
                "art": False,
                "resp": False,
            },
        },
    }
    template_id = data.get("template_id")
    state_initialized = False

    if template_id not in (None, ""):
        try:
            template_state = get_case_template_by_id(template_id)["initial_state"]
        except CaseTemplateError as exc:
            return jsonify({"error": str(exc), "error_code": exc.code}), 400
        initial_state = merge_simulation_state(initial_state, template_state)
        state_initialized = bool(template_state)

    if not name:
        return jsonify({
            "error": "Ein Sitzungsname ist erforderlich.",
            "error_code": "session_name_required",
        }), 400

    if monitor_type not in ("lb15", "k3"):
        return jsonify({
            "error": "Bitte wähle Taviq LB15 oder Taviq K3 als Monitor aus.",
            "error_code": "invalid_monitor_type",
        }), 400

    if len(name) > 60 or len(description) > 250:
        return jsonify({
            "error": "Die Eingabe ist zu lang.",
            "error_code": "session_input_too_long",
        }), 400

    session_id = f"SIM-{uuid4().hex[:8].upper()}"

    session = {
        "id": session_id,
        "name": name,
        "description": description,
        "monitor_type": monitor_type,
        "template_id": template_id if template_id not in (None, "") else None,
        "created_at": datetime.now(timezone.utc).isoformat(),

        "roles": {
            "instructor": None,
            "monitor": None
        },

        # PAGER-STATUS
        "pager": {
            "phase": "waiting",
            "message": "",
            "alert_id": None
        },

        # SIMULATIONSTIMER
        "timer_started_at": None,

        # GESPEICHERTER SIMULATIONSSTAND
        # Enthält unter anderem Kurven- und Vitalwertsichtbarkeit.
        "simulation_state": initial_state,
        "state_initialized": state_initialized,

        # EKG-AUFZEICHNUNGEN
        "ecg_records": [],

        # SIMULATIONSVERLAUF UND DOZENTENPROTOKOLL
        "timeline": [],
        "instructor_events": [],

        # ABSCHLUSSSTATUS
        "ended": False,
        "end_requested": False,
        "instructor_confirmed_end": False,
        "monitor_confirmed_end": False,
        "closed": False,
        "ended_at": None
    }

    with sessions_lock:
        sessions[session_id] = session

    socketio.emit("sessions_changed")

    return jsonify(session_to_dict(session)), 201


# =========================================
# API: SITZUNG LÖSCHEN
# =========================================

@app.route("/api/sessions/<session_id>", methods=["DELETE"])
def delete_session(session_id):
    cleanup_sessions()
    local_request = is_local_request()

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return jsonify({
                "success": False,
                "error": "Sitzung nicht gefunden.",
                "error_code": "session_not_found",
            }), 404

        instructor_connected = session["roles"]["instructor"] is not None
        monitor_connected = session["roles"]["monitor"] is not None

        if instructor_connected and monitor_connected:
            return jsonify({
                "success": False,
                "error": "Beide Teilnehmer sind noch verbunden.",
                "error_code": "session_delete_blocked",
            }), 409

        # Andere Geräte dürfen nur verwaiste Sitzungen schließen. Am
        # TAVIQ-Rechner bleibt das Schließen bei einer belegten Rolle möglich.
        status = session_to_dict(session)
        if not local_request and (
            status["instructor_connected"] or status["monitor_connected"]
        ):
            return jsonify({
                "success": False,
                "error": "Die Sitzung wird noch verwendet.",
                "error_code": "session_delete_blocked",
            }), 409

        del sessions[session_id]

        clients_to_remove = [
            sid
            for sid, client in socket_clients.items()
            if client["session_id"] == session_id
        ]

        for sid in clients_to_remove:
            socket_clients.pop(sid, None)

    socketio.emit(
        "session_closed",
        {"session_id": session_id},
        to=get_socket_room(session_id)
    )

    socketio.emit("sessions_changed")

    print(f"Sitzung gelöscht: {session_id}")

    return jsonify({"success": True})


# =========================================
# API: SITZUNG BEITRETEN
# =========================================

@app.route("/api/sessions/<session_id>/join", methods=["POST"])
def join_session(session_id):
    cleanup_sessions()

    data = read_json_object()
    role = data.get("role")

    if role not in ("instructor", "monitor"):
        return jsonify({
            "error": "Ungültige Rolle.",
            "error_code": "invalid_role",
        }), 400

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return jsonify({
                "error": "Sitzung nicht gefunden.",
                "error_code": "session_not_found",
            }), 404

        if session.get("closed"):
            return jsonify({
                "error": "Diese Sitzung wurde bereits geschlossen.",
                "error_code": "session_closed",
            }), 410

        if session["roles"][role] is not None:
            return jsonify({
                "error": "Diese Rolle ist bereits belegt.",
                "error_code": "role_already_assigned",
            }), 409

        token = uuid4().hex

        session["roles"][role] = {
            "token": token,
            "last_seen": current_time()
        }

    socketio.emit("sessions_changed")

    response = jsonify({
        "success": True,
        "token": token,
        "session_id": session_id,
        "role": role,
        "monitor_type": session.get("monitor_type", "lb15")
    })
    # Die Auswertung wird per Seitenaufruf geöffnet und kann daher keinen
    # Token im Body mitsenden. Kein "Secure": TAVIQ läuft im LAN über HTTP.
    response.set_cookie(
        report_cookie_name(session_id, role),
        token,
        httponly=True,
        samesite="Strict",
        path=f"/auswertung/{session_id}",
    )
    return response


def report_cookie_name(session_id, role):
    return f"taviq_report_{session_id}_{role}"


def has_report_access(session, role):
    connection = session["roles"].get(role)
    stored_token = connection.get("token") if connection else None
    token = request.cookies.get(report_cookie_name(session["id"], role), "")
    return bool(stored_token) and secrets.compare_digest(
        stored_token.encode(), token.encode()
    )


# =========================================
# API: MONITOR-STATUS UND MANUELLE FREIGABE
# =========================================

@app.route("/api/sessions/<session_id>/monitor-status", methods=["POST"])
def monitor_status(session_id):
    data = read_json_object()
    token = data.get("token")

    with sessions_lock:
        session = sessions.get(session_id)
        if not session:
            return jsonify({"error": "Sitzung nicht gefunden."}), 404

        instructor = session["roles"].get("instructor")
        if not instructor or instructor.get("token") != token:
            return jsonify({"error": "Dozentenverbindung nicht gültig."}), 403

        monitor = session["roles"].get("monitor")
        if not monitor:
            result = {"reserved": False, "connected": False, "age": None}
        else:
            age = max(0, int(current_time() - monitor.get("last_seen", 0)))
            result = {
                "reserved": True,
                "connected": age <= ROLE_TIMEOUT,
                "age": age
            }

    return jsonify(result)


@app.route("/api/sessions/<session_id>/release-monitor", methods=["POST"])
def release_monitor(session_id):
    data = read_json_object()
    token = data.get("token")
    disconnected_sids = []

    with sessions_lock:
        session = sessions.get(session_id)
        if not session:
            return jsonify({
                "error": "Sitzung nicht gefunden.",
                "error_code": "session_not_found",
            }), 404

        instructor = session["roles"].get("instructor")
        if not instructor or instructor.get("token") != token:
            return jsonify({
                "error": "Dozentenverbindung nicht gültig.",
                "error_code": "instructor_connection_invalid",
            }), 403

        monitor = session["roles"].get("monitor")
        if not monitor:
            return jsonify({"success": True, "released": False})

        age = max(0, current_time() - monitor.get("last_seen", 0))
        if age <= ROLE_TIMEOUT:
            return jsonify({
                "error": "Der Monitor ist noch verbunden. Eine Freigabe ist erst nach Verbindungsverlust möglich.",
                "error_code": "monitor_still_connected",
            }), 409

        session["roles"]["monitor"] = None
        for sid, client in list(socket_clients.items()):
            if client.get("session_id") == session_id and client.get("role") == "monitor":
                socket_clients.pop(sid, None)
                disconnected_sids.append(sid)

    for sid in disconnected_sids:
        socketio.emit("session_role_released", {"role": "monitor"}, to=sid)
        socketio.server.disconnect(sid, namespace="/")

    socketio.emit("sessions_changed")
    return jsonify({"success": True, "released": True})


# =========================================
# API: HEARTBEAT
# =========================================

@app.route("/api/sessions/<session_id>/heartbeat", methods=["POST"])
def session_heartbeat(session_id):
    data = read_json_object()

    role = data.get("role")
    token = data.get("token")

    if role not in ("instructor", "monitor") or not token:
        return jsonify({"error": "Ungültige Verbindung."}), 400

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return jsonify({"error": "Sitzung nicht gefunden."}), 404

        connection = session["roles"][role]

        if not connection or connection["token"] != token:
            return jsonify({
                "error": "Verbindung nicht mehr gültig."
            }), 403

        connection["last_seen"] = current_time()

    return jsonify({"success": True})


# =========================================
# API: SITZUNG VERLASSEN
# =========================================

@app.route("/api/sessions/<session_id>/leave", methods=["POST"])
def leave_session(session_id):
    """Gibt eine Rolle nur für das passende Sitzungstoken frei.

    Ein expliziter Instructor-Ausstieg kann zusätzlich die Monitorrolle
    freigeben. Der Endpunkt ist absichtlich idempotent.
    """
    data = read_json_object()

    role = data.get("role")
    token = data.get("token")

    if role not in ("instructor", "monitor") or not token:
        return jsonify({"error": "Ungültige Anfrage."}), 400

    disconnected_sids = []
    released = False
    release_monitor = role == "instructor" and data.get("release_monitor") is True
    monitor_released = False

    with sessions_lock:
        session = sessions.get(session_id)
        if not session:
            return jsonify({"success": True, "released": False})

        connection = session["roles"].get(role)
        if connection and secrets.compare_digest(
            str(connection.get("token") or ""),
            str(token)
        ):
            # Während der Auswertung bleibt die Rollenberechtigung erhalten.
            # Der Seitenwechsel zur Auswertungsseite löst pagehide aus; ohne
            # diese Ausnahme würde session.js das Token vor dem finalen
            # Sitzungsabschluss freigeben.
            if (
                session.get("ended")
                and session.get("instructor_confirmed_end")
                and not session.get("closed")
            ):
                return jsonify({
                    "success": True,
                    "released": False,
                    "preserved_for_report": True
                })

            session["roles"][role] = None
            released = True
            tokens_to_disconnect = {role: token}

            if release_monitor:
                monitor_connection = session["roles"].get("monitor")
                if monitor_connection:
                    session["roles"]["monitor"] = None
                    tokens_to_disconnect["monitor"] = monitor_connection.get("token")
                    monitor_released = True

            for sid, client in list(socket_clients.items()):
                client_role = client.get("role")
                if (client.get("session_id") == session_id
                        and client_role in tokens_to_disconnect
                        and client.get("token") == tokens_to_disconnect[client_role]):
                    socket_clients.pop(sid, None)
                    disconnected_sids.append(sid)

    for sid in disconnected_sids:
        socketio.server.disconnect(sid, namespace="/")

    if released:
        socketio.emit("sessions_changed")
        print(f"Sitzungsrolle regulär verlassen: {session_id} / {role}")

    result = {"success": True, "released": released}
    if release_monitor:
        result["monitor_released"] = monitor_released
    return jsonify(result)


# =========================================
# SEITENROUTEN
# =========================================

@app.route("/steuern")
def steuern():
    return render_template("steuern.html")


@app.route("/steuern/<session_id>")
def steuern_session(session_id):
    with sessions_lock:
        session = sessions.get(session_id)
        if not session:
            return "Simulation nicht gefunden.", 404
        session_name = session["name"]

    return render_template(
        "steuern.html",
        session_id=session_id,
        session_role="instructor",
        session_name=session_name,
    )


@app.route("/simulieren/lb15")
def lb15():
    return render_template("lb15.html")


@app.route("/simulieren/lb15/<session_id>")
def lb15_session(session_id):
    with sessions_lock:
        if session_id not in sessions:
            return "Simulation nicht gefunden.", 404

    return render_template(
        "lb15.html",
        session_id=session_id,
        session_role="monitor"
    )


@app.route("/simulieren/k3")
def k3():
    return render_template("k3.html")


@app.route("/simulieren/k3/<session_id>")
def k3_session(session_id):
    with sessions_lock:
        if session_id not in sessions:
            return "Simulation nicht gefunden.", 404

    return render_template(
        "k3.html",
        session_id=session_id,
        session_role="monitor"
    )


# =========================================
# SIMULATIONSAUSWERTUNG
# =========================================

@app.route("/auswertung/<session_id>")
def simulation_report(session_id):

    report_role = request.args.get("role", "instructor")
    if report_role not in ("instructor", "monitor"):
        return "Ungültige Sitzungsrolle.", 400

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return "Simulation nicht gefunden.", 404

        if not session.get("ended"):
            return "Die Simulation wurde noch nicht abgeschlossen.", 409

        if not has_report_access(session, report_role):
            return "Kein Zugriff auf diese Auswertung.", 403

        report_session_id = session["id"]

        report_data = {
            "session": {
                "id": session["id"],
                "name": session["name"],
                "description": session["description"],
                "created_at": session["created_at"],
                "ended_at": session.get("ended_at")
            },

            "timeline": list(session.get("timeline", [])),

            "events": list(session.get("instructor_events", []))
        }

    return render_template(
        "auswertung.html",
        report_data=report_data,
        report_role=report_role,
        report_session_id=report_session_id
    )


# =========================================
# API: AUSWERTUNG ABSCHLIESSEN
# =========================================

@app.route("/api/sessions/<session_id>/finish", methods=["POST"])
def finish_report_session(session_id):
    """Schließt eine beendete Sitzung nur mit gültigem Rollen-Token."""
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({
            "success": False,
            "error": "Authentifizierungsdaten fehlen."
        }), 401

    role = data.get("role")
    token = data.get("token")

    if role not in ("instructor", "monitor"):
        return jsonify({
            "success": False,
            "error": "Ungültige oder fehlende Sitzungsrolle."
        }), 400

    if not isinstance(token, str) or not token:
        return jsonify({
            "success": False,
            "error": "Sitzungstoken fehlt. Bitte erneut der Sitzung beitreten."
        }), 401

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return jsonify({
                "success": False,
                "error": "Sitzung nicht gefunden."
            }), 404

        # Rolle und Token müssen zu einer tatsächlich reservierten
        # Sitzungsverbindung gehören. Die Prüfung erfolgt auch dann, wenn
        # die Sitzung bereits geschlossen wurde (idempotente Wiederholung).
        connection = session.get("roles", {}).get(role)
        stored_token = str(connection.get("token") or "") if connection else ""
        if not stored_token or not secrets.compare_digest(stored_token, token):
            return jsonify({
                "success": False,
                "error": "Nicht autorisiert: Sitzungsrolle oder Token ist ungültig."
            }), 403

        # Die Auswertung bleibt nach der bestätigten Beendigung verfügbar,
        # bis eine der berechtigten Rollen sie endgültig abschließt.
        if not (
            session.get("ended")
            and session.get("instructor_confirmed_end")
        ):
            return jsonify({
                "success": False,
                "error": "Die Simulation wurde noch nicht vom Dozenten beendet."
            }), 409

        if session.get("closed"):
            return jsonify({
                "success": True,
                "url": "/"
            })

        session["closed"] = True

    socketio.emit(
        "session_closed",
        {
            "session_id": session_id,
            "url": "/"
        },
        to=get_socket_room(session_id)
    )

    socketio.emit("sessions_changed")

    print(f"Simulation endgültig geschlossen: {session_id}")

    return jsonify({
        "success": True,
        "url": "/"
    })


# =========================================
# SIMULATIONSVERLAUF UND DOZENTENPROTOKOLL
# =========================================

@socketio.on("etco2_pathology_update")
def handle_etco2_pathology_update(data):
    client = socket_clients.get(request.sid)
    allowed = {"normal", "obstruction", "cuff_leak", "patient_effort"}
    pathology = data.get("pathology") if isinstance(data, dict) else None
    if not client or client.get("role") != "instructor" or pathology not in allowed:
        return {"success": False, "error": "Ungültige ETCO2-Pathologie."}
    socketio.emit(
        "etco2_pathology_update",
        {"pathology": pathology},
        to=get_socket_room(client["session_id"])
    )
    return {"success": True}


@socketio.on("resus_analysis_countdown_update")
def handle_resus_analysis_countdown_update(data):
    client = socket_clients.get(request.sid)
    if not client or client.get("role") != "monitor" or not isinstance(data, dict):
        return {"success": False, "error": "Nicht autorisiert."}
    active = data.get("active") is True
    remaining = data.get("remaining")
    try:
        remaining = max(0.0, min(120.0, float(remaining))) if active else None
    except (TypeError, ValueError):
        return {"success": False, "error": "Ungültige Restzeit."}
    socketio.emit(
        "resus_analysis_countdown",
        {"active": active, "remaining": remaining},
        to=get_socket_room(client["session_id"])
    )
    return {"success": True}


@socketio.on("monitor_snapshot")
def handle_monitor_snapshot(data):
    client = socket_clients.get(request.sid)

    if not client or client.get("role") != "monitor" or not isinstance(data, dict):
        return {
            "success": False,
            "error": "Nicht autorisiert."
        }

    def optional_number(value):
        """Konvertiert einen einzelnen Messwert; fehlerhafte Werte
        dürfen nicht den kompletten Verlaufsdatensatz verwerfen."""
        if value is None or value == "":
            return None
        try:
            number = float(str(value).replace(",", "."))
        except (TypeError, ValueError):
            return None
        return number if math.isfinite(number) else None

    snapshot = {
        "timestamp": str(
            data.get("timestamp") or datetime.now(timezone.utc).isoformat()
        )[:40],
        "runtime": str(data.get("runtime") or "--:--")[:12],
        "hr": optional_number(data.get("hr")),
        "spo2": optional_number(data.get("spo2")),
        "co2": optional_number(data.get("co2")),
        "af": optional_number(data.get("af")),
        "systolic": optional_number(data.get("systolic")),
        "diastolic": optional_number(data.get("diastolic"))
    }

    with sessions_lock:
        session = sessions.get(client["session_id"])

        if not session or session.get("ended") or session.get("end_requested"):
            return {
                "success": False,
                "error": "Simulation ist bereits beendet."
            }

        connection = session["roles"].get("monitor")

        if not connection or connection.get("token") != client.get("token"):
            return {
                "success": False,
                "error": "Monitorverbindung nicht mehr gültig."
            }

        history = session.setdefault("timeline", [])
        history.append(snapshot)

        if len(history) > 20000:
            del history[:len(history) - 20000]

    return {"success": True}


@socketio.on("participant_action")
def handle_participant_action(data):
    client = socket_clients.get(request.sid)

    if not client or client.get("role") != "monitor" or not isinstance(data, dict):
        return {
            "success": False,
            "error": "Nur der Monitor darf Helferaktionen übermitteln."
        }

    title = str(data.get("title", "")).strip()[:120]
    category = str(data.get("category", "Helferhandlung")).strip()[:60]
    note = str(data.get("note", "")).strip()[:500]
    title_key = data.get("titleKey")
    title_params = data.get("titleParams", {})
    category_key = data.get("categoryKey")

    if not title:
        return {
            "success": False,
            "error": "Aktion ohne Bezeichnung."
        }
    if not isinstance(title_params, dict) or (
        len(title_params) > 8
        or any(
            not isinstance(key, str)
            or len(key) > 64
            or not isinstance(value, (str, int, float))
            or (isinstance(value, str) and len(value) > 256)
            or (isinstance(value, float) and not math.isfinite(value))
            for key, value in title_params.items()
        )
    ):
        return {
            "success": False,
            "error": "Ungültige Übersetzungsparameter für die Aktion."
        }
    if title_key is not None and (
        not isinstance(title_key, str)
        or title_key not in TAVIQ_TRANSLATIONS["de"]
    ):
        return {
            "success": False,
            "error": "Ungültiger Übersetzungsschlüssel für die Aktion."
        }
    if category_key is not None and (
        not isinstance(category_key, str)
        or category_key not in TAVIQ_TRANSLATIONS["de"]
    ):
        return {
            "success": False,
            "error": "Ungültiger Übersetzungsschlüssel für die Kategorie."
        }

    with sessions_lock:
        session = sessions.get(client["session_id"])

        if not session or session.get("ended") or session.get("end_requested"):
            return {
                "success": False,
                "error": "Die Simulation nimmt keine Aktionen mehr an."
            }

        connection = session["roles"].get("monitor")

        if not connection or connection.get("token") != client.get("token"):
            return {
                "success": False,
                "error": "Monitorverbindung nicht mehr gültig."
            }

        event = {
            "id": uuid4().hex,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "runtime": str(data.get("runtime") or "--:--")[:12],
            "category": category or "Helferhandlung",
            "title": title,
            "note": note,
            "actor": "Monitor / Helferbedienung"
        }
        if title_key:
            event["titleKey"] = title_key
            event["titleParams"] = title_params
        if category_key:
            event["categoryKey"] = category_key

        append_session_event(session, event)

    socketio.emit(
        "instructor_event_added",
        event,
        to=get_socket_room(client["session_id"])
    )

    return {
        "success": True,
        "event": event
    }


@socketio.on("instructor_event")
def handle_instructor_event(data):
    client = socket_clients.get(request.sid)

    if not client or client.get("role") != "instructor" or not isinstance(data, dict):
        return {
            "success": False,
            "error": "Nur der Dozent darf Ereignisse dokumentieren."
        }

    title = str(data.get("title", "")).strip()[:120]
    category = str(data.get("category", "Dokumentation")).strip()[:60]
    note = str(data.get("note", "")).strip()[:1000]
    title_key = data.get("titleKey")
    title_params = data.get("titleParams", {})
    category_key = data.get("categoryKey")

    if not title:
        return {
            "success": False,
            "error": "Bitte eine Ereignisbezeichnung eingeben."
        }
    if not isinstance(title_params, dict) or (
        len(title_params) > 8
        or any(
            not isinstance(key, str)
            or len(key) > 64
            or not isinstance(value, (str, int, float))
            or (isinstance(value, str) and len(value) > 256)
            or (isinstance(value, float) and not math.isfinite(value))
            for key, value in title_params.items()
        )
    ):
        return {
            "success": False,
            "error": "Ungültige Übersetzungsparameter."
        }
    if title_key is not None and (
        not isinstance(title_key, str)
        or title_key not in TAVIQ_TRANSLATIONS["de"]
    ):
        return {
            "success": False,
            "error": "Ungültiger Übersetzungsschlüssel für den Titel."
        }
    if category_key is not None and (
        not isinstance(category_key, str)
        or category_key not in TAVIQ_TRANSLATIONS["de"]
    ):
        return {
            "success": False,
            "error": "Ungültiger Übersetzungsschlüssel für die Kategorie."
        }

    event = {
        "id": uuid4().hex,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "runtime": str(data.get("runtime") or "--:--")[:12],
        "category": category or "Dokumentation",
        "title": title,
        "note": note
    }
    if title_key:
        event["titleKey"] = title_key
        event["titleParams"] = title_params
    if category_key:
        event["categoryKey"] = category_key

    with sessions_lock:
        session = sessions.get(client["session_id"])

        if not session or session.get("ended") or session.get("end_requested"):
            return {
                "success": False,
                "error": "Die Simulation nimmt keine Ereignisse mehr an."
            }

        connection = session["roles"].get("instructor")

        if not connection or connection.get("token") != client.get("token"):
            return {
                "success": False,
                "error": "Dozentenverbindung nicht mehr gültig."
            }

        append_session_event(session, event)

    socketio.emit(
        "instructor_event_added",
        event,
        to=get_socket_room(client["session_id"])
    )

    return {
        "success": True,
        "event": event
    }


# =========================================
# SIMULATION BEENDEN: DOZENT
# =========================================

@socketio.on("simulation_end")
def handle_simulation_end():
    client = socket_clients.get(request.sid)

    if not client or client.get("role") != "instructor":
        return {
            "success": False,
            "error": "Nur der Dozent darf die Simulation beenden."
        }

    with sessions_lock:
        session = sessions.get(client["session_id"])

        if not session:
            return {
                "success": False,
                "error": "Sitzung nicht gefunden."
            }

        if session.get("ended") or session.get("end_requested"):
            return {
                "success": False,
                "error": "Die Beendigung wurde bereits ausgelöst."
            }

        connection = session["roles"].get("instructor")

        if not connection or connection["token"] != client.get("token"):
            return {
                "success": False,
                "error": "Dozentenverbindung nicht mehr gültig."
            }

        session["end_requested"] = False
        session["instructor_confirmed_end"] = True
        session["ended"] = True
        session["ended_at"] = datetime.now(timezone.utc).isoformat()

    session_id = client["session_id"]
    instructor_url = f"/auswertung/{session_id}?role=instructor"
    monitor_url = f"/auswertung/{session_id}?role=monitor"
    connected_sids = [
        (sid, connected_client.get("role"))
        for sid, connected_client in list(socket_clients.items())
        if connected_client.get("session_id") == session_id
        and sid != request.sid
        and connected_client.get("role") in ("instructor", "monitor")
    ]

    for sid, role in connected_sids:
        socketio.emit(
            "simulation_report_ready",
            {"url": monitor_url if role == "monitor" else instructor_url},
            to=sid
        )

    return {"success": True, "url": instructor_url}


# =========================================
# SIMULATION BEENDEN: TEILNEHMER BESTÄTIGT
# =========================================

@socketio.on("simulation_end_confirm")
def handle_simulation_end_confirm():
    client = socket_clients.get(request.sid)

    if not client or client.get("role") != "monitor":
        return {
            "success": False,
            "error": "Nur der Teilnehmer am Monitor kann bestätigen."
        }

    with sessions_lock:
        session = sessions.get(client["session_id"])

        if not session or not session.get("end_requested"):
            return {
                "success": False,
                "error": "Es liegt keine Beendigungsanfrage vor."
            }

        connection = session["roles"].get("monitor")

        if not connection or connection.get("token") != client.get("token"):
            return {
                "success": False,
                "error": "Monitorverbindung nicht mehr gültig."
            }

        session["monitor_confirmed_end"] = True
        session["ended"] = True
        session["end_requested"] = False
        session["ended_at"] = datetime.now(timezone.utc).isoformat()

        both_confirmed = bool(session.get("instructor_confirmed_end"))

    if both_confirmed:
        session_id = client["session_id"]
        monitor_url = f"/auswertung/{session_id}?role=monitor"
        instructor_url = f"/auswertung/{session_id}?role=instructor"

        # Jede Seite erhält ihre eigene Rolle. Das ist für die
        # tokenbasierte Autorisierung auf der Auswertungsseite notwendig.
        instructor_sids = [
            sid
            for sid, connected_client in list(socket_clients.items())
            if connected_client.get("session_id") == session_id
            and connected_client.get("role") == "instructor"
        ]
        for instructor_sid in instructor_sids:
            socketio.emit(
                "simulation_report_ready",
                {"url": instructor_url},
                to=instructor_sid
            )

        # Der Monitor navigiert über das ACK dieses Socket.IO-Events.
        return {
            "success": True,
            "url": monitor_url
        }

    return {
        "success": False,
        "error": "Die Bestätigung des Dozenten fehlt noch."
    }


# =========================================
# SIMULATION ABSCHLIESSEN: SOCKET.IO
# =========================================

@socketio.on("simulation_finish")
def handle_simulation_finish():
    client = socket_clients.get(request.sid)

    if not client or client.get("role") not in ("instructor", "monitor"):
        return {
            "success": False,
            "error": "Nicht autorisiert."
        }

    with sessions_lock:
        session = sessions.get(client["session_id"])

        if not session or not session.get("ended"):
            return {
                "success": False,
                "error": "Die Simulation ist noch nicht beidseitig bestätigt."
            }

        connection = session["roles"].get(client["role"])

        if not connection or connection.get("token") != client.get("token"):
            return {
                "success": False,
                "error": "Verbindung nicht mehr gültig."
            }

        session["closed"] = True

    socketio.emit(
        "session_closed",
        {
            "session_id": client["session_id"],
            "url": "/"
        },
        to=get_socket_room(client["session_id"])
    )

    socketio.emit("sessions_changed")

    return {
        "success": True,
        "url": "/"
    }


# =========================================
# SOCKET.IO: VERBINDUNG HERSTELLEN
# =========================================
def send_initial_monitor_state(sid):
    """Sendet einen frischen, autorisierten Sitzungsstand auf explizite Anfrage.

    Der Snapshot wird erst nach dem abgeschlossenen Socket.IO-Connect vom
    Client angefordert und unmittelbar vor dem Senden unter sessions_lock
    gelesen. Die Emits bleiben innerhalb desselben Locks, damit ein parallel
    eintreffendes Update nicht vor einem älteren Initial-Snapshot gesendet wird.
    """

    with sessions_lock:
        client = socket_clients.get(sid)

        if not client:
            return {
                "success": False,
                "error": "Socket-Verbindung nicht mehr vorhanden."
            }

        session_id = client.get("session_id")
        role = client.get("role")
        token = client.get("token")

        if role not in ("instructor", "monitor"):
            return {
                "success": False,
                "error": "Ungültige Sitzungsrolle."
            }

        session = sessions.get(session_id)
        if not session:
            return {
                "success": False,
                "error": "Sitzung nicht gefunden."
            }

        connection = session.get("roles", {}).get(role)
        if not connection or connection.get("token") != token:
            return {
                "success": False,
                "error": "Verbindung nicht mehr gültig."
            }

        connection["last_seen"] = current_time()

        # Ausschließlich jetzt – nach der Client-Anfrage – den aktuellen
        # Sitzungsstand lesen. Keine beim Connect vorab kopierten Snapshots.
        simulation_state = deepcopy(session.get("simulation_state", {}))
        state_initialized = bool(
            session.get("state_initialized", session.get("template_id"))
        )
        pager_state = get_pager_state(session)
        ecg_records = deepcopy(session.get("ecg_records", []))
        end_requested = bool(session.get("end_requested"))
        ended = bool(session.get("ended"))

        # Die Reihenfolge der Initialdaten ist durch den Lock gegenüber
        # simulation_update, pacer_control und weiteren Zustandsänderungen
        # serialisiert.
        if role == "instructor":
            socketio.emit(
                "simulation_state",
                {
                    "state": simulation_state,
                    "has_state": state_initialized
                },
                to=sid
            )

        if simulation_state:
            socketio.emit(
                "simulation_update",
                simulation_state,
                to=sid
            )

        socketio.emit(
            "pager_state",
            pager_state,
            to=sid
        )

        socketio.emit(
            "ecg_history",
            {"records": ecg_records},
            to=sid
        )

        if ended:
            report_role = "monitor" if role == "monitor" else "instructor"
            socketio.emit(
                "simulation_report_ready",
                {"url": f"/auswertung/{session_id}?role={report_role}"},
                to=sid
            )
        elif role == "monitor" and end_requested:
            socketio.emit(
                "simulation_end_requested",
                {"session_id": session_id, "late_join": True},
                to=sid
            )

    print(f"Initialer Monitorzustand übertragen: {sid}")
    return {
        "success": True,
        "has_state": state_initialized
    }

# =========================================
# SOCKET.IO: VERBINDUNG HERSTELLEN
# =========================================

@socketio.on("connect")
def handle_socket_connect(auth=None):

    if not isinstance(auth, dict):
        return False

    session_id = auth.get("session_id")
    role = auth.get("role")
    token = auth.get("token")

    if (
        not isinstance(session_id, str)
        or role not in ("instructor", "monitor")
        or not isinstance(token, str)
    ):
        return False

    with sessions_lock:

        session = sessions.get(session_id)

        if not session:
            return False

        connection = session["roles"][role]

        if not connection or connection["token"] != token:
            return False

        connection["last_seen"] = current_time()

        socket_clients[request.sid] = {
            "session_id": session_id,
            "role": role,
            "token": token
        }

    # Socket.IO-Raum betreten. Der Client fordert den Initialzustand erst
    # nach seinem connect-Event explizit an; dadurch ist kein Timing-Delay nötig.
    join_room(get_socket_room(session_id))

    print(f"Socket verbunden: {session_id} / {role}")

    return True

@socketio.on("request_initial_state")
def handle_request_initial_state():
    """Initialisiert einen Client nach erfolgreichem Socket.IO-Connect."""
    return send_initial_monitor_state(request.sid)


# =========================================
# SOCKET.IO: VERBINDUNG TRENNEN
# =========================================

@socketio.on("disconnect")
def handle_socket_disconnect():

    with sessions_lock:
        client = socket_clients.pop(request.sid, None)

    if client:
        print(
            f"Socket getrennt: "
            f"{client['session_id']} / {client['role']}"
        )


# =========================================
# SOCKET.IO: SIMULATIONSDATEN EMPFANGEN
# =========================================

@socketio.on("simulation_update")
def handle_simulation_update(data):

    client = socket_clients.get(request.sid)

    if not client:
        return {
            "success": False,
            "error": "Nicht autorisiert."
        }

    if client["role"] != "instructor":
        return {
            "success": False,
            "error": "Nur der Dozent darf Werte senden."
        }

    if not isinstance(data, dict):
        return {
            "success": False,
            "error": "Ungültige Simulationsdaten."
        }

    session_id = client["session_id"]

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return {
                "success": False,
                "error": "Sitzung nicht gefunden."
            }

        connection = session["roles"]["instructor"]

        if not connection or connection["token"] != client["token"]:
            return {
                "success": False,
                "error": "Verbindung nicht mehr gültig."
            }

        connection["last_seen"] = current_time()

        # NEU:
        # Simulationsdaten in der Sitzung speichern.
        # Insbesondere bleiben dadurch die Sichtbarkeitseinstellungen
        # für Kurven und Vitalwerte beim Neuladen erhalten.

        session["simulation_state"] = merge_simulation_state(
            session.get("simulation_state", {}),
            data
        )
        session["state_initialized"] = True

        # Persistierung und Broadcast atomar serialisieren. So kann ein
        # späteres Update nicht vor einem älteren Snapshot ausgesendet werden.
        outgoing_data = deepcopy(session["simulation_state"])
        socketio.emit(
            "simulation_update",
            outgoing_data,
            to=get_socket_room(session_id),
            skip_sid=request.sid
        )

    return {"success": True}


# =========================================


# =========================================
# PACER-STEUERUNG VOM TEILNEHMERMONITOR
# =========================================

@socketio.on("pacer_control")
def handle_pacer_control(data):
    client = socket_clients.get(request.sid)
    if not client or client.get("role") != "monitor":
        return {"success": False, "error": "Pacer darf nur vom Teilnehmermonitor gesteuert werden."}
    if not isinstance(data, dict):
        return {"success": False, "error": "Ungültige Pacer-Daten."}
    try:
        pacer_state = {
            "active": bool(data.get("active", False)),
            "sync": bool(data.get("sync", False)),
            "current": max(0, min(200, int(data.get("current", 0)))),
            "rate": max(30, min(180, int(data.get("rate", 70)))),
            "capture": bool(data.get("capture", False)),
            "threshold": max(0, min(150, int(data.get("threshold", 50))))
        }
    except (TypeError, ValueError, OverflowError):
        return {"success": False, "error": "Ungültige Pacer-Einstellungen."}

    session_id = client["session_id"]
    with sessions_lock:
        session = sessions.get(session_id)
        if not session:
            return {"success": False, "error": "Sitzung nicht gefunden."}
        session["simulation_state"] = session.get("simulation_state", {})
        previous_pacer = session["simulation_state"].get("pacer", {})
        previous_capture = bool(previous_pacer.get("active") and previous_pacer.get("capture"))
        pacer_state["capture"] = bool(pacer_state["active"] and pacer_state["capture"])

        # Ein Capture-Ereignis wird genau beim erstmaligen Erreichen
        # des elektrischen Capture protokolliert (nicht beim Einschalten
        # des Pacers ohne Capture). Die HR-Zeitreihe liegt bereits in
        # session["timeline"] und wird in der Auswertung mit diesem
        # Zeitstempel abgeglichen.
        if pacer_state["capture"] and not previous_capture:
            timeline = session.get("timeline", [])
            runtime = timeline[-1].get("runtime", "--:--") if timeline else "--:--"
            capture_point = timeline[-1] if timeline else {}
            capture_hr_before = capture_point.get("hr")
            event = {
                "id": uuid4().hex,
                "timestamp": datetime.now(timezone.utc).isoformat(),
                "runtime": str(runtime)[:12],
                "category": "Pacing",
                "title": "Elektrischer Capture durch Pacing",
                "pacing_current_ma": pacer_state["current"],
                "pacing_rate": pacer_state["rate"],
                "capture_threshold_ma": pacer_state["threshold"],
                "capture_hr_before": capture_hr_before,
                "note": (
                    f"Elektrischer Capture erreicht bei {pacer_state['current']} mA "
                    f"und {pacer_state['rate']} /min Pacing-Frequenz "
                    f"(Dozentenschwelle: {pacer_state['threshold']} mA)."
                ),
                "actor": "Teilnehmermonitor / Pacing"
            }
            append_session_event(session, event)

        session["simulation_state"]["pacer"] = pacer_state
        outgoing_data = deepcopy(session["simulation_state"])
        socketio.emit(
            "simulation_update",
            outgoing_data,
            to=get_socket_room(session_id),
            skip_sid=request.sid
        )
    return {"success": True}

# 12-KANAL-EKG: ZULÄSSIGE ABLEITUNGEN
# =========================================

ECG_LEADS_6 = {
    "I", "II", "III",
    "aVR", "aVL", "aVF",
    "II-long"
}

ECG_LEADS_12 = {
    "I", "II", "III",
    "aVR", "aVL", "aVF",
    "V1", "V2", "V3", "V4", "V5", "V6",
    "II-long"
}


# =========================================
# 12-KANAL-EKG: AUFZEICHNUNGEN SPEICHERN
# =========================================

@socketio.on("ecg_record_save")
def handle_ecg_record_save(data):
    """Speichert einen fertigen EKG-Snapshot unveränderlich in der Sitzung."""

    client = socket_clients.get(request.sid)

    if not client or client.get("role") != "monitor":
        return {
            "success": False,
            "error": "Nur der Monitor darf EKG-Aufzeichnungen speichern."
        }

    if not isinstance(data, dict):
        return {
            "success": False,
            "error": "Ungültige EKG-Aufzeichnung."
        }

    lead_paths = data.get("lead_paths")
    vitals = data.get("vitals")

    if not isinstance(lead_paths, dict):
        return {
            "success": False,
            "error": "Ungültige EKG-Ableitungen."
        }

    received_leads = set(lead_paths.keys())

    if received_leads not in (ECG_LEADS_6, ECG_LEADS_12):
        return {
            "success": False,
            "error": "Die EKG-Ableitungen sind unvollständig oder ungültig."
        }

    if not all(
        isinstance(path, str) and len(path) <= 12000
        for path in lead_paths.values()
    ):
        return {
            "success": False,
            "error": "Ungültige Kurvendaten."
        }

    if not isinstance(vitals, dict):
        return {
            "success": False,
            "error": "Vitalwerte fehlen."
        }

    try:
        clean_vitals = {
            "hr": int(vitals["hr"]),
            "spo2": int(vitals["spo2"]),
            "co2": int(vitals["co2"]),
            "af": int(vitals["af"]),
            "systolic": int(vitals["systolic"]),
            "diastolic": int(vitals["diastolic"])
        }

    except (KeyError, TypeError, ValueError, OverflowError):
        return {
            "success": False,
            "error": "Vitalwerte sind unvollständig."
        }

    if any(abs(value) > 1000 for value in clean_vitals.values()):
        return {
            "success": False,
            "error": "Vitalwerte außerhalb des zulässigen Bereichs."
        }

    if sum(len(path) for path in lead_paths.values()) > 100000:
        return {
            "success": False,
            "error": "Die EKG-Aufzeichnung ist zu groß."
        }

    session_id = client["session_id"]

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return {
                "success": False,
                "error": "Sitzung nicht gefunden."
            }

        connection = session["roles"].get("monitor")

        if not connection or connection.get("token") != client.get("token"):
            return {
                "success": False,
                "error": "Die Monitorverbindung ist nicht mehr gültig."
            }

        record = {
            "id": uuid4().hex,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "vitals": clean_vitals,
            "lead_paths": dict(lead_paths),
            "paper_speed": "25 mm/s",
            "gain": "10 mm/mV"
        }

        records = session.setdefault("ecg_records", [])
        records.append(record)
        del records[:-MAX_ECG_RECORDS]
        history = list(records)
        socketio.emit(
            "ecg_history",
            {"records": history},
            to=request.sid
        )

    return {
        "success": True,
        "record": record
    }


# =========================================
# EKG-HISTORIE ABRUFEN
# =========================================

@socketio.on("ecg_history_get")
def handle_ecg_history_get():
    client = socket_clients.get(request.sid)

    if not client or client.get("role") != "monitor":
        return {
            "success": False,
            "error": "Nicht autorisiert."
        }

    with sessions_lock:
        session = sessions.get(client["session_id"])

        if not session:
            return {
                "success": False,
                "error": "Sitzung nicht gefunden."
            }

        connection = session["roles"].get("monitor")

        if not connection or connection.get("token") != client.get("token"):
            return {
                "success": False,
                "error": "Verbindung nicht mehr gültig."
            }

        records = list(session.get("ecg_records", []))

    return {
        "success": True,
        "records": records
    }


# =========================================
# PAGER: ALARMIERUNG AUSLÖSEN
# =========================================

@socketio.on("pager_alert")
def handle_pager_alert(data):

    client = socket_clients.get(request.sid)

    if not client or client["role"] != "instructor":
        return {
            "success": False,
            "error": "Nur der Dozent darf alarmieren."
        }

    if not isinstance(data, dict):
        return {
            "success": False,
            "error": "Ungültige Alarmmeldung."
        }

    session_id = client["session_id"]

    message = str(data.get("message", "")).strip()

    if not message:
        return {
            "success": False,
            "error": "Die Alarmmeldung darf nicht leer sein."
        }

    message = message[:500]
    alert_id = uuid4().hex

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return {
                "success": False,
                "error": "Sitzung nicht gefunden."
            }

        pager = session["pager"]

        if pager["phase"] != "waiting":
            return {
                "success": False,
                "error": "Die Pagerphase wurde bereits gestartet."
            }

        pager["phase"] = "alerting"
        pager["message"] = message
        pager["alert_id"] = alert_id

        if session["timer_started_at"] is None:
            session["timer_started_at"] = current_time()

    broadcast_pager_state(session_id)

    socketio.start_background_task(
        pager_timeout,
        session_id,
        alert_id
    )

    print(f"Pager-Alarm ausgelöst: {session_id}")

    return {"success": True}


# =========================================
# PAGER: ALARM DURCH TEILNEHMER QUITTIEREN
# =========================================

@socketio.on("pager_acknowledge")
def handle_pager_acknowledge():

    client = socket_clients.get(request.sid)

    if not client or client["role"] != "monitor":
        return {
            "success": False,
            "error": "Nur der Teilnehmer darf den Pager quittieren."
        }

    session_id = client["session_id"]

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return {
                "success": False,
                "error": "Sitzung nicht gefunden."
            }

        pager = session["pager"]

        if pager["phase"] != "alerting":
            return {
                "success": False,
                "error": "Es läuft keine Pageralarmierung."
            }

        pager["phase"] = "message"

    broadcast_pager_state(session_id)

    print(f"Pager durch Teilnehmer quittiert: {session_id}")

    return {"success": True}


# =========================================
# PAGER: MIT OK ZUM MONITOR
# =========================================

@socketio.on("pager_continue")
def handle_pager_continue():

    client = socket_clients.get(request.sid)

    if not client or client["role"] != "monitor":
        return {
            "success": False,
            "error": "Nicht autorisiert."
        }

    session_id = client["session_id"]

    with sessions_lock:
        session = sessions.get(session_id)

        if not session:
            return {
                "success": False,
                "error": "Sitzung nicht gefunden."
            }

        pager = session["pager"]

        if pager["phase"] != "message":
            return {
                "success": False,
                "error": "Die Alarmmeldung ist noch nicht freigegeben."
            }

        pager["phase"] = "monitor"

    broadcast_pager_state(session_id)

    print(f"Teilnehmer startet Taviq LB15: {session_id}")

    return {"success": True}


# =========================================
# PAGER: PHASE DURCH DOZENT ÜBERSPRINGEN
# =========================================

# =========================================
# PAGER: PHASE DURCH DOZENT ÜBERSPRINGEN
# =========================================

@socketio.on("pager_skip")
def handle_pager_skip(data=None):

    client = socket_clients.get(request.sid)

    if not client or client["role"] != "instructor":
        return {
            "success": False,
            "error": "Nur der Dozent darf die Pagerphase überspringen."
        }

    session_id = client["session_id"]

    with sessions_lock:

        session = sessions.get(session_id)

        if not session:
            return {
                "success": False,
                "error": "Sitzung nicht gefunden."
            }

        pager = session["pager"]

        if pager["phase"] == "monitor":
            return {
                "success": False,
                "error": "Die Pagerphase wurde bereits übersprungen."
            }

        pager["phase"] = "monitor"

        if session["timer_started_at"] is None:
            session["timer_started_at"] = current_time()

        # Aktuellen Zustand einschließlich Sichtbarkeit sichern.
        simulation_state = deepcopy(
            session.get("simulation_state", {})
        )

        # Monitor-Socket der Sitzung ermitteln.
        monitor_sid = next(
            (
                sid
                for sid, socket_client in socket_clients.items()
                if (
                    socket_client.get("session_id") == session_id
                    and socket_client.get("role") == "monitor"
                )
            ),
            None
        )

        # Zustand und dazugehörigen Broadcast gemeinsam serialisieren.
        if simulation_state and monitor_sid:
            socketio.emit(
                "simulation_update",
                simulation_state,
                to=monitor_sid
            )

    # Pagerstatus frisch aus der Sitzung lesen und übertragen.
    broadcast_pager_state(session_id)

    print(f"Pagerphase übersprungen: {session_id}")

    return {"success": True}

# =========================================
# SERVERSTART
# =========================================

if __name__ == "__main__":

    port = get_server_port()
    print("Patientensimulation gestartet.")
    print("Im lokalen Netzwerk erreichbar über:")
    print(f"http://<IP-DES-RECHNERS>:{port}")

    socketio.run(
        app,
        host="0.0.0.0",
        port=port,
        debug=False,
        use_reloader=False,
        allow_unsafe_werkzeug=True
    )