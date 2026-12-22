"""Prüfungen für HTTP-Routen, Fallvorlagen und Netzwerkhelfer."""

import base64
import json
from io import BytesIO
from ipaddress import ip_address
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image


MIB = 1024 * 1024


def data_url(image_bytes, mime="png"):
    return f"data:image/{mime};base64,{base64.b64encode(image_bytes).decode('ascii')}"


def image_bytes(size=(4, 4), image_format="PNG", pad_to=0):
    buffer = BytesIO()
    Image.new("1", size).save(buffer, format=image_format)
    data = buffer.getvalue()
    # Anhängsel nach dem Bildende machen die Datei exakt so groß wie gewünscht.
    return data + b"\0" * max(0, pad_to - len(data))


@pytest.fixture
def template_dir(taviq_module):
    directory = Path(taviq_module.app.config["CASE_TEMPLATE_DIR"])
    directory.mkdir()
    return directory


def write_template(directory, name="Fall.bp", content='{"name": "Fall"}'):
    path = directory / name
    path.write_text(content, encoding="utf-8")
    return path


def symlink_or_skip(link, target):
    try:
        link.symlink_to(target)
    except (OSError, NotImplementedError):
        pytest.skip("Symlinks sind hier nicht erlaubt")


# ---------------------------------------------------------------- Vorlagenprüfung

VITAL_LIMITS = {"puls": 250, "atemfrequenz": 60, "etco2": 100, "spo2": 100}


@pytest.mark.parametrize("field,maximum", VITAL_LIMITS.items())
def test_vital_start_values_accept_exact_bounds(taviq_module, field, maximum):
    for value in (0, maximum):
        result = taviq_module._normalize_case_template(
            {"name": "A", "startwerte": {field: value}}, "a.bp"
        )
        (vital,) = result["initial_state"]["vitals"].values()
        assert vital["target"] == value


@pytest.mark.parametrize("field,maximum", VITAL_LIMITS.items())
def test_vital_start_values_reject_invalid_values(taviq_module, field, maximum):
    for value in (-0.001, maximum + 0.001, True, "50", None, float("nan"), float("inf")):
        with pytest.raises(taviq_module.CaseTemplateError):
            taviq_module._normalize_case_template(
                {"name": "A", "startwerte": {field: value}}, "a.bp"
            )


@pytest.mark.parametrize(
    "value", ["250/150", "20/0", "100/80", " 120 / 80 "],
)
def test_blood_pressure_limits_are_accepted(taviq_module, value):
    result = taviq_module._normalize_case_template(
        {"name": "A", "startwerte": {"blutdruck": value}}, "a.bp"
    )
    assert "bp" in result["initial_state"]["vitals"]


@pytest.mark.parametrize(
    "value",
    ["251/100", "200/151", "99/80", "19/0", "120", "a/80", "120/", "-120/80", "120/80/1", 120],
)
def test_blood_pressure_violations_have_own_error_code(taviq_module, value):
    with pytest.raises(taviq_module.CaseTemplateError) as error:
        taviq_module._normalize_case_template(
            {"name": "A", "startwerte": {"blutdruck": value}}, "a.bp"
        )
    assert error.value.code == "invalid_blood_pressure"


@pytest.mark.parametrize(
    "changes",
    [
        {"name": "x" * 60},
        {"beschreibung": "x" * 250},
        {"alarm": {"stichwort": "x" * 120, "kurzinformation": "x" * 1000,
                   "einsatzadresse": "x" * 200}},
        {"ekg": {"ableitung": 6, "pathologien": [], "reanimationsrhythmus": "VF"}},
    ],
    ids=["name", "description", "alarm", "ecg"],
)
def test_template_texts_and_ecg_at_limit_are_accepted(taviq_module, changes):
    result = taviq_module._normalize_case_template({"name": "A", **changes}, "a.bp")
    assert result["id"] == "a.bp"


INVALID_TEMPLATES = {
    "not-object": [],
    "unknown-field": {"name": "A", "extra": 1},
    "name-missing": {},
    "name-blank": {"name": "  "},
    "name-too-long": {"name": "x" * 61},
    "name-number": {"name": 1},
    "description-too-long": {"name": "A", "beschreibung": "x" * 251},
    "description-type": {"name": "A", "beschreibung": None},
    "vitals-type": {"name": "A", "startwerte": []},
    "vitals-unknown": {"name": "A", "startwerte": {"temp": 37}},
    "ecg-type": {"name": "A", "ekg": []},
    "ecg-unknown": {"name": "A", "ekg": {"x": 1}},
    "ecg-leads": {"name": "A", "ekg": {"ableitung": 8}},
    "ecg-leads-float": {"name": "A", "ekg": {"ableitung": 6.0}},
    "pathology-unknown": {"name": "A", "ekg": {"pathologien": ["nope"]}},
    "pathology-type": {"name": "A", "ekg": {"pathologien": "af"}},
    "pathology-item": {"name": "A", "ekg": {"pathologien": [["af"]]}},
    "rhythm-unknown": {"name": "A", "ekg": {"reanimationsrhythmus": "XY"}},
    "rhythm-type": {"name": "A", "ekg": {"reanimationsrhythmus": []}},
    "alarm-type": {"name": "A", "alarm": "Alarm"},
    "alarm-unknown": {"name": "A", "alarm": {"x": ""}},
    "alarm-keyword": {"name": "A", "alarm": {"stichwort": "x" * 121}},
    "alarm-info": {"name": "A", "alarm": {"kurzinformation": "x" * 1001}},
    "alarm-address": {"name": "A", "alarm": {"einsatzadresse": "x" * 201}},
}


@pytest.mark.parametrize("raw", INVALID_TEMPLATES.values(), ids=INVALID_TEMPLATES.keys())
def test_invalid_template_structures_are_rejected(taviq_module, raw):
    with pytest.raises(taviq_module.CaseTemplateError) as error:
        taviq_module._normalize_case_template(raw, "a.bp")
    assert error.value.code == "invalid_template"


@pytest.mark.parametrize(
    "mime,image_format,size,pad_to",
    [
        ("png", "PNG", (4, 4), MIB),
        ("png", "PNG", (8192, 1), 0),
        ("png", "PNG", (4000, 4000), 0),
        ("jpeg", "JPEG", (4, 4), 0),
        ("webp", "WEBP", (4, 4), 0),
    ],
    ids=["max-bytes", "max-width", "max-pixels", "jpeg", "webp"],
)
def test_cover_images_within_limits_are_accepted(taviq_module, mime, image_format, size, pad_to):
    content = image_bytes(size, image_format, pad_to)
    assert taviq_module._decode_case_template_cover(data_url(content, mime)) == (mime, content)


INVALID_COVERS = {
    "not-string": lambda: 5,
    "wrong-scheme": lambda: "data:image/gif;base64,AAAA",
    "bad-padding": lambda: "data:image/png;base64,abc",
    "empty": lambda: "data:image/png;base64,",
    "one-byte-too-big": lambda: data_url(image_bytes(pad_to=MIB + 1)),
    "encoding-too-long": lambda: data_url(image_bytes(pad_to=MIB + 4)),
    "wrong-signature": lambda: data_url(image_bytes(), "jpeg"),
    "truncated": lambda: data_url(image_bytes()[:20]),
    "too-wide": lambda: data_url(image_bytes((8193, 1))),
    "too-high": lambda: data_url(image_bytes((1, 8193))),
    "too-many-pixels": lambda: data_url(image_bytes((4001, 4000))),
}


@pytest.mark.parametrize("build", INVALID_COVERS.values(), ids=INVALID_COVERS.keys())
def test_invalid_cover_images_are_rejected(taviq_module, build):
    with pytest.raises(taviq_module.CaseTemplateError):
        taviq_module._decode_case_template_cover(build())


@pytest.mark.parametrize(
    "content",
    [b"\xff\xfe\x00", b" " * (2 * MIB + 1), b"{", b"[1]"],
    ids=["not-utf8", "oversize", "broken-json", "not-object"],
)
def test_unreadable_template_files_are_listed_as_errors(client, template_dir, content):
    (template_dir / "Defekt.bp").write_bytes(content)
    write_template(template_dir)

    listed = client.get("/api/case-templates").get_json()
    assert [item["id"] for item in listed["templates"]] == ["Fall.bp"]
    assert [item["file"] for item in listed["errors"]] == ["Defekt.bp"]
    for suffix in ("", "/cover"):
        assert client.get(f"/api/case-templates/Defekt.bp{suffix}").status_code == 400


def test_symlinked_template_is_neither_read_nor_deleted(client, template_dir, tmp_path):
    outside = write_template(tmp_path, "aussen.bp")
    inside = write_template(template_dir)
    symlink_or_skip(template_dir / "Extern.bp", outside)
    symlink_or_skip(template_dir / "Intern.bp", inside)

    listed = client.get("/api/case-templates").get_json()
    assert [item["id"] for item in listed["templates"]] == ["Fall.bp"]
    for name in ("Extern.bp", "Intern.bp"):
        assert client.get(f"/api/case-templates/{name}").status_code == 400
        assert client.delete(f"/api/case-templates/{name}").status_code in (400, 404)
        created = client.post("/api/sessions", json={"name": "S", "template_id": name})
        assert created.status_code == 400
    assert outside.exists() and inside.exists()


@pytest.mark.parametrize("name", ["notes.txt", "Fall", ".bp"])
def test_invalid_template_names_are_refused_by_every_route(client, template_dir, name):
    url = f"/api/case-templates/{name}"
    for method, target in (("get", url), ("get", url + "/cover"), ("delete", url)):
        assert getattr(client, method)(target).status_code == 400
    assert client.put(url, json={"name": "A"}).status_code == 400


@pytest.mark.parametrize(
    "template_id",
    ["../aussen.bp", "..", "sub/Fall.bp", 5, "Fehlt.bp"],
    ids=["traversal", "dotdot", "subfolder", "number", "missing"],
)
def test_session_creation_refuses_bad_template_ids(
    client, template_dir, tmp_path, taviq_module, template_id
):
    write_template(tmp_path, "aussen.bp")
    response = client.post("/api/sessions", json={"name": "S", "template_id": template_id})
    assert response.status_code == 400
    assert not taviq_module.sessions


@pytest.mark.parametrize(
    "name,expected",
    [
        ('a<b>c:d"e/f\\g|h?i*j', "a-b-c-d-e-f-g-h-i-j.bp"),
        ("Atem    Not", "Atem-Not.bp"),
        ("Zeile\x00\x1fEnde", "Zeile--Ende.bp"),
        (" ..- ", "Fallvorlage.bp"),
        ("CON", "Fallvorlage-CON.bp"),
        ("lpt9", "Fallvorlage-lpt9.bp"),
        ("com1.daten", "Fallvorlage-com1.daten.bp"),
        ("CONSOLE", "CONSOLE.bp"),
        ("x" * 80, "x" * 60 + ".bp"),
        ("x" * 59 + " y", "x" * 59 + ".bp"),
    ],
    ids=["forbidden", "spaces", "control", "empty", "con", "lpt", "reserved-stem",
         "not-reserved", "long", "trailing-separator"],
)
def test_template_filenames_are_safe(taviq_module, name, expected):
    assert taviq_module._case_template_filename(name) == expected


# ---------------------------------------------------------------- Speichern und Verwalten

BAD_BODIES = {
    "plain-text": ("kein json", "text/plain", 400, "invalid_request"),
    "broken-json": ("{", "application/json", 400, "invalid_request"),
    "list": ("[]", "application/json", 400, "invalid_request"),
    "surrogate": ('{"name": "\\ud800"}', "application/json", 400, "invalid_request"),
    "invalid-template": ('{"name": ""}', "application/json", 400, "invalid_template"),
    "too-large": (" " * (2 * MIB + 1), "application/json", 413, "template_too_large"),
}


@pytest.mark.parametrize("method", ["post", "put"])
@pytest.mark.parametrize("body,content_type,status,code", BAD_BODIES.values(), ids=BAD_BODIES.keys())
def test_bad_template_bodies_leave_files_untouched(
    client, template_dir, method, body, content_type, status, code
):
    existing = write_template(template_dir)
    url = "/api/case-templates" + ("/Fall.bp" if method == "put" else "")

    response = getattr(client, method)(url, data=body, content_type=content_type)

    assert response.status_code == status
    assert response.get_json()["error_code"] == code
    assert list(template_dir.iterdir()) == [existing]
    assert existing.read_text(encoding="utf-8") == '{"name": "Fall"}'


def test_missing_template_yields_not_found(client, template_dir):
    url = "/api/case-templates/Fehlt.bp"
    for response in (client.get(url), client.put(url, json={"name": "A"})):
        assert response.status_code == 404
        assert response.get_json()["error_code"] == "template_not_found"
    assert client.delete(url).status_code == 404
    assert client.get(url + "/cover").status_code == 404
    assert not list(template_dir.iterdir())


def test_failed_update_keeps_original_and_removes_temporary_file(
    client, template_dir, taviq_module, monkeypatch
):
    existing = write_template(template_dir)

    def fail(*args):
        raise OSError("Datenträger voll")

    monkeypatch.setattr(taviq_module.os, "replace", fail)
    response = client.put("/api/case-templates/Fall.bp", json={"name": "Neu"})

    assert response.status_code == 500
    assert response.get_json()["error_code"] == "storage_failure"
    assert list(template_dir.iterdir()) == [existing]
    assert existing.read_text(encoding="utf-8") == '{"name": "Fall"}'


def test_template_directory_that_is_a_file_is_reported(client, taviq_module):
    Path(taviq_module.app.config["CASE_TEMPLATE_DIR"]).write_text("x", encoding="utf-8")

    assert client.get("/api/case-templates").status_code == 500
    saved = client.post("/api/case-templates", json={"name": "A"})
    assert saved.status_code == 500
    assert saved.get_json()["error_code"] == "storage_failure"


def test_missing_template_directory_lists_nothing(client):
    assert client.get("/api/case-templates").get_json() == {"templates": [], "errors": []}


# ---------------------------------------------------------------- Sitzungen und Seiten


@pytest.mark.parametrize("role", [None, "instructor", "monitor"])
def test_session_with_at_most_one_role_can_be_deleted_locally(
    client, session_factory, join_factory, taviq_module, role
):
    session_id = session_factory()["id"]
    if role:
        join_factory(session_id, role)

    response = client.delete(f"/api/sessions/{session_id}")

    assert response.status_code == 200
    assert response.get_json() == {"success": True}
    assert session_id not in taviq_module.sessions


def test_deleting_unknown_session_returns_not_found(client):
    response = client.delete("/api/sessions/SIM-MISSING1")
    assert response.status_code == 404
    assert response.get_json()["error_code"] == "session_not_found"


@pytest.mark.parametrize(
    "flags,role,status,code",
    [
        ({"closed": True}, "monitor", 410, "session_closed"),
        ({"closed": True}, "instructor", 410, "session_closed"),
        ({"ended": True}, "instructor", 409, "role_already_assigned"),
    ],
    ids=["closed-free-role", "closed-taken-role", "ended-taken-role"],
)
def test_join_is_refused_for_finished_sessions(
    client, session_factory, join_factory, taviq_module, flags, role, status, code
):
    session_id = session_factory()["id"]
    join_factory(session_id, "instructor")
    taviq_module.sessions[session_id].update(flags)

    response = client.post(f"/api/sessions/{session_id}/join", json={"role": role})

    assert response.status_code == status
    assert response.get_json()["error_code"] == code


def test_releasing_a_free_monitor_role_is_a_no_op(client, session_factory, join_factory):
    session_id = session_factory()["id"]
    token = join_factory(session_id, "instructor")

    response = client.post(f"/api/sessions/{session_id}/release-monitor", json={"token": token})

    assert response.get_json() == {"success": True, "released": False}


@pytest.mark.parametrize("monitor", ["lb15", "k3"])
def test_monitor_session_page_requires_existing_session(client, session_factory, monitor):
    session_id = session_factory()["id"]
    assert client.get(f"/simulieren/{monitor}/{session_id}").status_code == 200
    assert client.get(f"/simulieren/{monitor}/SIM-MISSING1").status_code == 404
    assert client.get("/steuern/SIM-MISSING1").status_code == 404
    assert client.get("/auswertung/SIM-MISSING1").status_code == 404


@pytest.mark.parametrize("first,second", [("monitor", "instructor"), ("instructor", "monitor")])
def test_either_role_can_finish_the_report_and_the_other_may_repeat(
    client, session_factory, join_factory, taviq_module, first, second
):
    session_id = session_factory()["id"]
    tokens = {role: join_factory(session_id, role) for role in (first, second)}
    taviq_module.sessions[session_id].update(ended=True, instructor_confirmed_end=True)

    for role in (first, second):
        response = client.post(
            f"/api/sessions/{session_id}/finish", json={"role": role, "token": tokens[role]}
        )
        assert response.get_json() == {"success": True, "url": "/"}
    assert taviq_module.sessions[session_id]["closed"] is True
    assert client.get("/api/sessions").get_json() == []


FINISH_ERRORS = {
    "no-body": (None, 401),
    "bad-role": ({"role": "guest", "token": "t"}, 400),
    "no-token": ({"role": "monitor"}, 401),
    "token-type": ({"role": "monitor", "token": 7}, 401),
    "other-roles-token": ({"role": "monitor", "token": "INSTRUCTOR"}, 403),
    "free-role": ({"role": "monitor", "token": "x"}, 403),
}


@pytest.mark.parametrize("body,status", FINISH_ERRORS.values(), ids=FINISH_ERRORS.keys())
def test_finish_refuses_invalid_credentials(
    client, session_factory, join_factory, taviq_module, body, status
):
    session_id = session_factory()["id"]
    token = join_factory(session_id, "instructor")
    taviq_module.sessions[session_id].update(ended=True, instructor_confirmed_end=True)
    if body and body.get("token") == "INSTRUCTOR":
        body = {**body, "token": token}

    response = client.post(f"/api/sessions/{session_id}/finish", json=body)

    assert response.status_code == status
    assert response.get_json()["success"] is False
    assert not taviq_module.sessions[session_id]["closed"]


def test_finish_unknown_session_returns_not_found(client):
    response = client.post(
        "/api/sessions/SIM-MISSING1/finish", json={"role": "monitor", "token": "t"}
    )
    assert response.status_code == 404


# ---------------------------------------------------------------- Netzwerk


@pytest.mark.parametrize(
    "value,expected",
    [(None, 5000), ("8080", 8080), ("1", 1), ("65535", 65535),
     ("0", 5000), ("65536", 5000), ("-1", 5000), ("abc", 5000), ("", 5000)],
)
def test_server_port_comes_from_environment(taviq_module, monkeypatch, value, expected):
    if value is None:
        monkeypatch.delenv("TAVIQ_PORT", raising=False)
    else:
        monkeypatch.setenv("TAVIQ_PORT", value)
    assert taviq_module.get_server_port() == expected


@pytest.mark.parametrize("fails", [False, True], ids=["reachable", "offline"])
def test_lan_ip_uses_probe_socket_and_closes_it(taviq_module, monkeypatch, fails):
    closed = []

    class Probe:
        def __init__(self, *args):
            pass

        def connect(self, address):
            if fails:
                raise OSError("kein Netz")

        def getsockname(self):
            return ("192.168.7.8", 1234)

        def close(self):
            closed.append(True)

    monkeypatch.setattr(
        taviq_module, "socket", SimpleNamespace(socket=Probe, AF_INET=2, SOCK_DGRAM=2)
    )
    result = taviq_module.get_lan_ip()

    assert closed == [True]
    if fails:
        with pytest.raises(ValueError):
            ip_address(result)
    else:
        assert result == "192.168.7.8"


@pytest.mark.parametrize(
    "remote,local",
    [("127.0.0.1", True), ("127.5.6.7", True), ("::1", True), ("::ffff:127.0.0.1", True),
     ("192.168.1.10", True), ("192.168.1.11", False), ("::ffff:192.168.1.11", False),
     ("2001:db8::1", False), ("kein-host", False), ("", False)],
)
def test_local_request_detection(app, taviq_module, monkeypatch, remote, local):
    monkeypatch.setattr(taviq_module, "get_lan_ip", lambda: "192.168.1.10")
    with app.test_request_context("/", environ_base={"REMOTE_ADDR": remote}):
        assert taviq_module.is_local_request() is local


def test_server_info_and_qr_code_use_lan_address(client, taviq_module, monkeypatch):
    monkeypatch.setattr(taviq_module, "get_lan_ip", lambda: "192.168.1.10")
    monkeypatch.setenv("TAVIQ_PORT", "8123")

    assert client.get("/api/server-info").get_json() == {
        "lan_ip": "192.168.1.10",
        "port": 8123,
        "url": "http://192.168.1.10:8123",
    }
    first = client.get("/api/server-qr-code")
    assert first.status_code == 200
    assert first.mimetype == "image/png"
    with Image.open(BytesIO(first.data)) as image:
        image.load()
        assert image.format == "PNG"
        assert image.width == image.height > 100

    # Der Code hängt vom Ziel ab, zeigt also nicht auf eine feste Adresse.
    monkeypatch.setenv("TAVIQ_PORT", "8124")
    assert client.get("/api/server-qr-code").data != first.data


def test_translation_script_contains_both_catalogs(client):
    text = client.get("/locales.js").get_data(as_text=True)
    payload = json.loads(text.split("=", 1)[1].strip().rstrip(";"))
    assert set(payload["locales"]) == {"de", "en"}
