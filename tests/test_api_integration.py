"""Integrationstests für Flask-Routen und die Sitzungsverwaltung."""

import base64
from io import BytesIO
from pathlib import Path
import re

from PIL import Image


def test_main_pages_render_successfully(client):
    for path in (
        "/",
        "/vorlagen/neu",
        "/impressum",
        "/versionsverlauf",
        "/steuern",
        "/simulieren/lb15",
        "/simulieren/k3",
    ):
        response = client.get(path)
        assert response.status_code == 200, path
        assert response.data


def test_version_history_shows_final_release_before_beta_entries(client):
    response = client.get("/versionsverlauf")

    assert response.status_code == 200
    html = response.get_data(as_text=True)
    release_position = html.index('data-i18n-key="versionHistory.release10.versionTitle"')
    beta_position = html.index('data-i18n-key="versionHistory.beta15.versionTitle"')
    assert release_position < beta_position
    assert 'datetime="2026-12-17"' in html
    assert 'data-i18n-key="versionHistory.release10.scenarioFeatureTitle"' in html


def test_case_template_editor_renders_keyed_content(client):
    response = client.get("/vorlagen/neu")

    assert response.status_code == 200
    html = response.get_data(as_text=True)
    assert (
        '<title data-i18n-key="caseTemplates.page.title">'
        "Fallvorlagen | TAVIQ</title>"
    ) in html
    assert 'data-i18n-key="caseTemplates.content.ecg"' in html
    assert 'data-i18n-key="home.content.ventricularFibrillationLowAmplitude"' in html
    assert 'data-i18n-placeholder="instructor.content.systolic"' in html


def test_lb15_page_renders_keyed_monitor_content(client):
    response = client.get("/simulieren/lb15")

    assert response.status_code == 200
    html = response.get_data(as_text=True)
    assert (
        '<title data-i18n-key="common.content.taviqLb15PatientSimulation">'
        "Taviq LB15 | Patientensimulation</title>"
    ) in html
    assert 'data-i18n-key="monitor.status.digitalPager"' in html
    assert (
        'data-i18n-key="monitor.content.thePatientSimulationHasBeenPausedByTheInstructor"'
        in html
    )
    assert (
        'data-i18n-aria-label="common.form.dialTurnToSelectPressToConfirmAndEdit"'
        in html
    )


def test_instructor_page_renders_monitor_status_target(client, session_factory):
    session = session_factory()

    response = client.get(f"/steuern/{session['id']}")

    assert response.status_code == 200
    html = response.get_data(as_text=True)
    assert 'id="monitorConnectionPanel"' in html
    assert 'id="monitorConnectionState"' in html
    assert 'id="monitorConnectionDetail"' in html
    assert (
        '<title data-i18n-key="instructor.page.title">Simulation steuern</title>'
        in html
    )
    assert 'data-i18n-key="instructor.content.heartRateAndEcg"' in html
    assert 'data-i18n-key="common.content.session">Sitzung</span>' in html
    runtime_start = html.index('<div class="runtime-panel">')
    vital_section = html.index("<!-- VITALWERTE -->", runtime_start)
    runtime_end = html.rfind("</div>", runtime_start, vital_section)
    status_position = html.index(
        'id="monitorConnectionPanel"', runtime_start, vital_section
    )
    assert runtime_start < status_position < runtime_end
    assert '<section class="monitor-connection-panel"' not in html


def test_page_scripts_load_after_the_translation_runtime(
    client, session_factory, join_factory, taviq_module
):
    """Seitenskripte nutzen window.TaviqI18n teils schon beim Laden."""
    session_id = session_factory()["id"]
    join_factory(session_id, "instructor")
    pages = {
        "/": "js/index.js",
        f"/steuern/{session_id}": "js/steuern.js",
        f"/simulieren/lb15/{session_id}": "js/session.js",
        f"/simulieren/k3/{session_id}": "js/session.js",
        f"/auswertung/{session_id}?role=instructor": "js/auswertung.js",
    }
    taviq_module.sessions[session_id]["ended"] = True

    for url, script in pages.items():
        html = client.get(url).get_data(as_text=True)
        assert script in html, url
        assert html.index("js/i18n.js") < html.index(script), url


def test_generic_instructor_page_omits_session_monitor_status(client):
    response = client.get("/steuern")

    assert response.status_code == 200
    assert 'id="monitorConnectionPanel"' not in response.get_data(as_text=True)


def test_legacy_monitor_routes_are_removed(client):
    for path in (
        "/simulieren/lp15",
        "/simulieren/lp15/SIM-LEGACY1",
        "/simulieren/c3",
        "/simulieren/c3/SIM-LEGACY1",
    ):
        assert client.get(path).status_code == 404


def test_create_session_validates_required_and_maximum_lengths(client):
    missing_name = client.post("/api/sessions", json={"name": "   "})
    assert missing_name.status_code == 400
    assert "Sitzungsname" in missing_name.get_json()["error"]

    long_name = client.post("/api/sessions", json={"name": "x" * 61})
    assert long_name.status_code == 400

    long_description = client.post(
        "/api/sessions",
        json={"name": "Gültiger Name", "description": "x" * 251},
    )
    assert long_description.status_code == 400


def test_create_session_and_list_sessions(client, taviq_module):
    response = client.post(
        "/api/sessions",
        json={"name": "  Reanimation  ", "description": "  Kammerflimmern  "},
    )

    assert response.status_code == 201
    created = response.get_json()
    assert re.fullmatch(r"SIM-[A-F0-9]{8}", created["id"])
    assert created["name"] == "Reanimation"
    assert created["description"] == "Kammerflimmern"
    assert created["monitor_type"] == "lb15"
    assert created["instructor"] is False
    assert created["monitor"] is False
    assert taviq_module.sessions[created["id"]]["simulation_state"]["spo2SensorConnected"] is False
    assert taviq_module.sessions[created["id"]]["state_initialized"] is False
    assert taviq_module.sessions[created["id"]]["simulation_state"]["visibility"]["curves"] == {
        "ecg": False,
        "spo2": False,
        "co2": False,
        "art": False,
        "resp": False,
    }

    listed = client.get("/api/sessions")
    assert listed.status_code == 200
    assert listed.get_json() == [created]


def test_create_session_persists_selected_monitor_and_validates_it(client):
    created_response = client.post(
        "/api/sessions",
        json={
            "name": "K3-Simulation",
            "monitor_type": "k3",
        },
    )

    assert created_response.status_code == 201
    created = created_response.get_json()
    assert created["monitor_type"] == "k3"
    assert client.get("/api/sessions").get_json() == [created]

    joined = client.post(
        f"/api/sessions/{created['id']}/join",
        json={"role": "monitor"},
    )
    assert joined.status_code == 200
    assert joined.get_json()["monitor_type"] == "k3"

    invalid = client.post(
        "/api/sessions",
        json={"name": "Invalid monitor", "monitor_type": "unknown"},
    )
    assert invalid.status_code == 400
    assert "Monitor" in invalid.get_json()["error"]


def test_k3_session_route_requires_existing_session(client, session_factory):
    missing = client.get("/simulieren/k3/SIM-MISSING1")
    assert missing.status_code == 404

    session = session_factory()
    response = client.get(f"/simulieren/k3/{session['id']}")

    assert response.status_code == 200
    assert b'class="lb15-page k3-page"' in response.data
    assert b'<title data-i18n-key="common.content.taviqK3PatientSimulation">Taviq K3 | Patientensimulation</title>' in response.data
    for asset_path in (
        "/static/css/lb15.css",
        "/static/css/k3.css",
        "/static/js/lb15.js",
        "/static/js/k3.js",
    ):
        assert asset_path.encode() in response.data
        assert client.get(asset_path).status_code == 200


def test_case_template_loads_initial_values_when_creating_session(
    client, taviq_module, monkeypatch, tmp_path
):
    template = tmp_path / "Atemnot.bp"
    template.write_text(
        """{
          "name": "Atemnot",
          "beschreibung": "Zunehmende Atemnot.",
          "startwerte": {
            "puls": 118,
            "blutdruck": "145/85",
            "spo2": 88
          },
          "ekg": {
            "ableitung": 12,
            "pathologien": ["af"],
            "reanimationsrhythmus": "NONE"
          },
          "alarm": {
            "stichwort": "Atemnot",
            "kurzinformation": "Patient ansprechbar.",
            "einsatzadresse": "Musterstraße 1"
          }
        }""",
        encoding="utf-8",
    )
    monkeypatch.setitem(taviq_module.app.config, "CASE_TEMPLATE_DIR", str(tmp_path))

    listed = client.get("/api/case-templates")
    assert listed.status_code == 200
    available = listed.get_json()["templates"]
    assert len(available) == 1
    assert available[0]["id"] == "Atemnot.bp"
    assert available[0]["name"] == "Atemnot"
    assert "initial_state" not in available[0]

    created = client.post(
        "/api/sessions",
        json={
            "name": "Atemnot · Gruppe 1",
            "description": "Eigene Sitzungsbeschreibung",
            "template_id": "Atemnot.bp",
        },
    )
    assert created.status_code == 201
    assert created.get_json()["name"] == "Atemnot · Gruppe 1"
    assert created.get_json()["description"] == "Eigene Sitzungsbeschreibung"
    stored = taviq_module.sessions[created.get_json()["id"]]["simulation_state"]
    assert stored["vitals"]["hr"] == {
        "current": 118,
        "target": 118,
        "enabled": False,
    }
    assert stored["vitals"]["bp"]["targetDiastolic"] == 85
    assert stored["ecgMode"] == 12
    assert stored["ecgPathologies"]["selected"] == ["af"]
    assert stored["alarm"]["address"] == "Musterstraße 1"
    assert stored["visibility"]["curves"]["ecg"] is False
    assert taviq_module.sessions[created.get_json()["id"]]["state_initialized"] is True


def test_invalid_case_templates_are_reported_and_cannot_create_sessions(
    client, taviq_module, monkeypatch, tmp_path
):
    (tmp_path / "Ungültig.bp").write_text("{ ungültig", encoding="utf-8")
    monkeypatch.setitem(taviq_module.app.config, "CASE_TEMPLATE_DIR", str(tmp_path))

    listed = client.get("/api/case-templates")
    assert listed.status_code == 200
    assert listed.get_json()["templates"] == []
    assert listed.get_json()["errors"][0]["file"] == "Ungültig.bp"

    created = client.post(
        "/api/sessions",
        json={"name": "Atemnot", "template_id": "Ungültig.bp"},
    )
    assert created.status_code == 400
    assert "JSON" in created.get_json()["error"]


def test_case_template_directory_is_created_with_example_and_migrates_legacy_files(
    taviq_module, tmp_path
):
    legacy_directory = tmp_path / "fallvorlagen"
    legacy_directory.mkdir()
    legacy_template = legacy_directory / "EigenerFall.bp"
    legacy_template.write_text('{"name": "Eigener Fall"}', encoding="utf-8")
    blueprint_directory = tmp_path / "Blueprints"

    created = taviq_module.ensure_case_template_directory(
        blueprint_directory,
        legacy_directory,
    )

    assert created is True
    assert taviq_module._read_case_template(blueprint_directory / "Atemnot.bp")["name"] == "Atemnot"
    migrated = blueprint_directory / "EigenerFall.bp"
    assert migrated.read_text(encoding="utf-8") == legacy_template.read_text(encoding="utf-8")
    assert taviq_module.ensure_case_template_directory(
        blueprint_directory,
        legacy_directory,
    ) is False

    custom_sample = legacy_directory / "Atemnot.bp"
    custom_sample.write_text('{"name": "Individuelle Atemnot"}', encoding="utf-8")
    taviq_module.ensure_case_template_directory(blueprint_directory, legacy_directory)
    assert taviq_module._read_case_template(blueprint_directory / "Atemnot.bp")["name"] == "Atemnot"
    assert taviq_module._read_case_template(
        blueprint_directory / "Atemnot-legacy.bp"
    )["name"] == "Individuelle Atemnot"
    taviq_module.ensure_case_template_directory(blueprint_directory, legacy_directory)
    assert not (blueprint_directory / "Atemnot-legacy-legacy.bp").exists()


def test_case_template_can_be_created_updated_and_deleted(
    client, taviq_module, monkeypatch, tmp_path
):
    blueprint_directory = tmp_path / "Blueprints"
    monkeypatch.setitem(
        taviq_module.app.config,
        "CASE_TEMPLATE_DIR",
        str(blueprint_directory),
    )
    template = {
        "name": "Sepsis",
        "beschreibung": "Fieber und reduzierter Allgemeinzustand.",
        "startwerte": {"puls": 110, "spo2": 94},
        "ekg": {"ableitung": 12, "pathologien": ["af"]},
    }

    created = client.post("/api/case-templates", json=template)
    assert created.status_code == 201
    template_id = created.get_json()["template"]["id"]
    template_path = blueprint_directory / template_id
    assert template_path.exists()

    duplicate = client.post("/api/case-templates", json=template)
    assert duplicate.status_code == 409
    assert duplicate.get_json()["error_code"] == "duplicate_filename"
    assert template_path.exists()

    invalid_blood_pressure = client.post(
        "/api/case-templates",
        json={"name": "Ungültiger Blutdruck", "startwerte": {"blutdruck": "120/110"}},
    )
    assert invalid_blood_pressure.status_code == 400
    assert invalid_blood_pressure.get_json()["error_code"] == "invalid_blood_pressure"

    loaded = client.get(f"/api/case-templates/{template_id}")
    assert loaded.status_code == 200
    assert loaded.get_json()["template"] == template

    updated_data = {
        **template,
        "name": "Sepsis – Verlauf",
        "startwerte": {"puls": 125, "blutdruck": "100/60"},
    }
    updated = client.put(
        f"/api/case-templates/{template_id}",
        json=updated_data,
    )
    assert updated.status_code == 200
    assert updated.get_json()["template"]["name"] == "Sepsis – Verlauf"
    assert template_path.exists()
    assert client.get(f"/api/case-templates/{template_id}").get_json()["template"] == updated_data

    deleted = client.delete(f"/api/case-templates/{template_id}")
    assert deleted.status_code == 200
    assert not template_path.exists()

    missing = client.get(f"/api/case-templates/{template_id}")
    assert missing.status_code == 404


def test_case_template_cover_is_embedded_listed_and_served(
    client, taviq_module, monkeypatch, tmp_path
):
    blueprint_directory = tmp_path / "Blueprints"
    monkeypatch.setitem(
        taviq_module.app.config,
        "CASE_TEMPLATE_DIR",
        str(blueprint_directory),
    )
    image_buffer = BytesIO()
    Image.new("RGB", (4, 4), (42, 105, 132)).save(image_buffer, format="PNG")
    image_bytes = image_buffer.getvalue()
    cover_image = f"data:image/png;base64,{base64.b64encode(image_bytes).decode('ascii')}"
    template = {"name": "Schock", "cover_image": cover_image}

    created = client.post("/api/case-templates", json=template)
    assert created.status_code == 201
    template_id = created.get_json()["template"]["id"]
    stored = (blueprint_directory / template_id).read_text(encoding="utf-8")
    assert cover_image in stored

    listed = client.get("/api/case-templates").get_json()["templates"]
    listed_by_id = {template["id"]: template for template in listed}
    assert listed_by_id[template_id]["has_cover"] is True
    cover = client.get(f"/api/case-templates/{template_id}/cover")
    assert cover.status_code == 200
    assert cover.mimetype == "image/png"
    assert cover.data == image_bytes

    loaded = client.get(f"/api/case-templates/{template_id}").get_json()["template"]
    assert loaded["cover_image"] == cover_image
    removed = client.put(
        f"/api/case-templates/{template_id}",
        json={"name": "Schock"},
    )
    assert removed.status_code == 200
    assert client.get(f"/api/case-templates/{template_id}/cover").status_code == 404
    listed_after_removal = client.get("/api/case-templates").get_json()["templates"]
    listed_after_removal_by_id = {
        template["id"]: template for template in listed_after_removal
    }
    assert listed_after_removal_by_id[template_id]["has_cover"] is False


def test_case_template_rejects_invalid_cover_images(client):
    invalid_covers = (
        "https://example.com/image.jpg",
        "data:image/png;base64,not-base64!",
        "data:image/png;base64," + base64.b64encode(b"not a PNG").decode("ascii"),
        "data:image/png;base64,"
        + base64.b64encode(b"\x89PNG\r\n\x1a\nnot a real png").decode("ascii"),
    )
    for cover_image in invalid_covers:
        response = client.post(
            "/api/case-templates",
            json={"name": "Ungültiges Foto", "cover_image": cover_image},
        )
        assert response.status_code == 400


def test_case_template_editor_and_mutations_are_local_only(
    client, taviq_module, monkeypatch, tmp_path
):
    monkeypatch.setattr(taviq_module, "get_lan_ip", lambda: "192.168.1.10")
    blueprint_directory = tmp_path / "Blueprints"
    blueprint_directory.mkdir()
    template_path = blueprint_directory / "Local.bp"
    template_path.write_text('{"name": "Local"}', encoding="utf-8")
    monkeypatch.setitem(
        taviq_module.app.config,
        "CASE_TEMPLATE_DIR",
        str(blueprint_directory),
    )
    remote = {"REMOTE_ADDR": "192.168.1.20"}

    assert client.get("/vorlagen/neu", environ_base=remote).status_code == 403
    assert b"Fallvorlagen verwalten" not in client.get("/", environ_base=remote).data
    assert client.post(
        "/api/case-templates",
        json={"name": "Remote"},
        environ_base=remote,
    ).status_code == 403
    assert client.get("/api/case-templates/Local.bp", environ_base=remote).status_code == 403
    assert client.put(
        "/api/case-templates/Local.bp",
        json={"name": "Remote"},
        environ_base=remote,
    ).status_code == 403
    assert client.delete(
        "/api/case-templates/Local.bp",
        environ_base=remote,
    ).status_code == 403
    assert template_path.exists()


def test_join_session_validates_role_session_and_duplicate_reservation(
    client, session_factory, join_factory
):
    session = session_factory()
    session_id = session["id"]

    invalid_role = client.post(
        f"/api/sessions/{session_id}/join",
        json={"role": "guest"},
    )
    assert invalid_role.status_code == 400
    assert invalid_role.get_json()["error_code"] == "invalid_role"

    missing_session = client.post(
        "/api/sessions/SIM-MISSING1/join",
        json={"role": "monitor"},
    )
    assert missing_session.status_code == 404
    assert missing_session.get_json()["error_code"] == "session_not_found"

    instructor_token = join_factory(session_id, "instructor")
    assert instructor_token

    duplicate = client.post(
        f"/api/sessions/{session_id}/join",
        json={"role": "instructor"},
    )
    assert duplicate.status_code == 409
    assert duplicate.get_json()["error_code"] == "role_already_assigned"

    monitor_token = join_factory(session_id, "monitor")
    assert monitor_token != instructor_token


def test_session_mutation_errors_include_stable_codes(client, session_factory, join_factory):
    missing_name = client.post("/api/sessions", json={})
    assert missing_name.status_code == 400
    assert missing_name.get_json()["error_code"] == "session_name_required"

    invalid_monitor = client.post(
        "/api/sessions",
        json={"name": "Fehler", "monitor_type": "unknown"},
    )
    assert invalid_monitor.status_code == 400
    assert invalid_monitor.get_json()["error_code"] == "invalid_monitor_type"

    long_name = client.post(
        "/api/sessions",
        json={"name": "X" * 61},
    )
    assert long_name.status_code == 400
    assert long_name.get_json()["error_code"] == "session_input_too_long"

    session = session_factory()
    session_id = session["id"]
    join_factory(session_id, "instructor")
    join_factory(session_id, "monitor")
    blocked_delete = client.delete(f"/api/sessions/{session_id}")
    assert blocked_delete.status_code == 409
    assert blocked_delete.get_json()["error_code"] == "session_delete_blocked"


def test_monitor_status_requires_instructor_token_and_reports_connection(
    client, session_factory, join_factory
):
    session = session_factory()
    session_id = session["id"]
    instructor_token = join_factory(session_id, "instructor")
    join_factory(session_id, "monitor")

    unauthorized = client.post(
        f"/api/sessions/{session_id}/monitor-status",
        json={"token": "wrong-token"},
    )
    assert unauthorized.status_code == 403

    status = client.post(
        f"/api/sessions/{session_id}/monitor-status",
        json={"token": instructor_token},
    )
    assert status.status_code == 200
    assert status.get_json()["reserved"] is True
    assert status.get_json()["connected"] is True


def test_stale_monitor_can_be_released_by_instructor(
    client, session_factory, join_factory, monkeypatch, taviq_module
):
    now = {"value": 1000.0}
    monkeypatch.setattr(taviq_module, "current_time", lambda: now["value"])

    session = session_factory()
    session_id = session["id"]
    instructor_token = join_factory(session_id, "instructor")
    join_factory(session_id, "monitor")

    now["value"] += taviq_module.ROLE_TIMEOUT + 1
    status = client.post(
        f"/api/sessions/{session_id}/monitor-status",
        json={"token": instructor_token},
    )
    assert status.get_json()["reserved"] is True
    assert status.get_json()["connected"] is False

    released = client.post(
        f"/api/sessions/{session_id}/release-monitor",
        json={"token": instructor_token},
    )
    assert released.status_code == 200
    assert released.get_json() == {"success": True, "released": True}


def test_connected_monitor_cannot_be_released_yet(
    client, session_factory, join_factory
):
    session = session_factory()
    session_id = session["id"]
    instructor_token = join_factory(session_id, "instructor")
    join_factory(session_id, "monitor")

    response = client.post(
        f"/api/sessions/{session_id}/release-monitor",
        json={"token": instructor_token},
    )

    assert response.status_code == 409
    assert response.get_json()["error_code"] == "monitor_still_connected"

    invalid_token = client.post(
        f"/api/sessions/{session_id}/release-monitor",
        json={"token": "invalid"},
    )
    assert invalid_token.status_code == 403
    assert invalid_token.get_json()["error_code"] == "instructor_connection_invalid"

    missing_session = client.post(
        "/api/sessions/missing-session/release-monitor",
        json={"token": instructor_token},
    )
    assert missing_session.status_code == 404
    assert missing_session.get_json()["error_code"] == "session_not_found"


def test_heartbeat_and_leave_require_valid_role_token(
    client, session_factory, join_factory
):
    session = session_factory()
    session_id = session["id"]
    token = join_factory(session_id, "monitor")

    invalid_heartbeat = client.post(
        f"/api/sessions/{session_id}/heartbeat",
        json={"role": "monitor", "token": "wrong"},
    )
    assert invalid_heartbeat.status_code == 403

    heartbeat = client.post(
        f"/api/sessions/{session_id}/heartbeat",
        json={"role": "monitor", "token": token},
    )
    assert heartbeat.status_code == 200
    assert heartbeat.get_json()["success"] is True

    invalid_leave = client.post(
        f"/api/sessions/{session_id}/leave",
        json={"role": "monitor", "token": "wrong"},
    )
    assert invalid_leave.status_code == 200
    assert invalid_leave.get_json()["released"] is False

    leave = client.post(
        f"/api/sessions/{session_id}/leave",
        json={"role": "monitor", "token": token},
    )
    assert leave.status_code == 200
    assert leave.get_json()["released"] is True

    # Zweiter Aufruf ist idempotent und darf keinen Fehler auslösen.
    repeated_leave = client.post(
        f"/api/sessions/{session_id}/leave",
        json={"role": "monitor", "token": token},
    )
    assert repeated_leave.status_code == 200
    assert repeated_leave.get_json()["released"] is False


def test_instructor_leave_releases_monitor_when_requested(
    client, session_factory, join_factory
):
    session = session_factory()
    session_id = session["id"]
    instructor_token = join_factory(session_id, "instructor")
    join_factory(session_id, "monitor")

    response = client.post(
        f"/api/sessions/{session_id}/leave",
        json={
            "role": "instructor",
            "token": instructor_token,
            "release_monitor": True,
        },
    )

    assert response.status_code == 200
    assert response.get_json() == {
        "success": True,
        "released": True,
        "monitor_released": True,
    }

    monitor_rejoin = client.post(
        f"/api/sessions/{session_id}/join",
        json={"role": "monitor"},
    )
    assert monitor_rejoin.status_code == 200


def test_instructor_leave_keeps_monitor_reserved_by_default(
    client, session_factory, join_factory
):
    session = session_factory()
    session_id = session["id"]
    instructor_token = join_factory(session_id, "instructor")
    join_factory(session_id, "monitor")

    response = client.post(
        f"/api/sessions/{session_id}/leave",
        json={"role": "instructor", "token": instructor_token},
    )

    assert response.status_code == 200
    assert response.get_json() == {"success": True, "released": True}

    monitor_rejoin = client.post(
        f"/api/sessions/{session_id}/join",
        json={"role": "monitor"},
    )
    assert monitor_rejoin.status_code == 409


def test_session_cannot_be_deleted_while_both_roles_are_reserved(
    client, session_factory, join_factory
):
    session = session_factory()
    session_id = session["id"]
    join_factory(session_id, "instructor")
    join_factory(session_id, "monitor")

    conflict = client.delete(f"/api/sessions/{session_id}")
    assert conflict.status_code == 409


def test_report_page_checks_session_state_and_role(
    client, session_factory, join_factory, taviq_module
):
    session = session_factory()
    session_id = session["id"]
    join_factory(session_id, "monitor")

    not_finished = client.get(f"/auswertung/{session_id}")
    assert not_finished.status_code == 409

    invalid_role = client.get(f"/auswertung/{session_id}?role=guest")
    assert invalid_role.status_code == 400

    taviq_module.sessions[session_id]["ended"] = True
    taviq_module.sessions[session_id]["timeline"] = [
        {"runtime": "00:10", "hr": 80}
    ]
    taviq_module.sessions[session_id]["instructor_events"] = [
        {"title": "CPR gestartet", "category": "Reanimation"}
    ]

    report = client.get(f"/auswertung/{session_id}?role=monitor")
    assert report.status_code == 200
    assert b"report_role" in report.data or b"SIMULATION_REPORT" in report.data
    assert (
        b'<title data-i18n-key="common.content.simulationReportTaviqLb15">'
        b"Simulationsauswertung | Taviq LB15</title>"
    ) in report.data


def test_report_requires_the_role_token_of_a_participant(
    app, client, session_factory, join_factory, taviq_module
):
    session_id = session_factory()["id"]
    join_factory(session_id, "instructor")
    taviq_module.sessions[session_id]["ended"] = True

    assert client.get(f"/auswertung/{session_id}?role=instructor").status_code == 200
    assert client.get(f"/auswertung/{session_id}?role=monitor").status_code == 403

    stranger = app.test_client()
    assert stranger.get(f"/auswertung/{session_id}?role=instructor").status_code == 403


def test_other_devices_can_only_delete_abandoned_sessions(
    client, session_factory, join_factory, monkeypatch, taviq_module
):
    monkeypatch.setattr(taviq_module, "get_lan_ip", lambda: "192.168.1.10")
    remote = {"REMOTE_ADDR": "192.168.1.20"}
    session_id = session_factory()["id"]
    join_factory(session_id, "instructor")

    blocked = client.delete(f"/api/sessions/{session_id}", environ_base=remote)
    assert blocked.status_code == 409
    assert blocked.get_json()["error_code"] == "session_delete_blocked"

    taviq_module.sessions[session_id]["roles"]["instructor"]["last_seen"] = 0
    assert client.delete(
        f"/api/sessions/{session_id}", environ_base=remote
    ).status_code == 200


def test_local_management_rejects_foreign_host_names(
    client, monkeypatch, taviq_module, tmp_path
):
    monkeypatch.setitem(taviq_module.app.config, "CASE_TEMPLATE_DIR", str(tmp_path))
    monkeypatch.setattr(taviq_module.socket, "gethostname", lambda: "Dozent-PC")

    for host in ("attacker.example:5000", "localhost.attacker.example", "[broken"):
        response = client.post(
            "/api/case-templates", json={"name": "Fremd"}, headers={"Host": host}
        )
        assert response.status_code in (400, 403), host
    assert list(tmp_path.iterdir()) == []

    for host in ("localhost:5000", "127.0.0.1:5000", "[::1]:5000", "dozent-pc.local"):
        assert client.get("/vorlagen/neu", headers={"Host": host}).status_code == 200, host


def test_socketio_does_not_allow_foreign_origins(client):
    response = client.get(
        "/socket.io/?EIO=4&transport=polling",
        headers={"Origin": "http://attacker.example"},
    )
    assert response.status_code == 400
    assert "Access-Control-Allow-Origin" not in response.headers

    same_origin = client.get(
        "/socket.io/?EIO=4&transport=polling",
        headers={"Origin": "http://localhost"},
    )
    assert same_origin.status_code == 200


def test_json_endpoints_treat_non_objects_as_empty_input(client, session_factory):
    session_id = session_factory()["id"]
    assert client.post("/api/sessions", json=["x"]).status_code == 400
    assert client.post(f"/api/sessions/{session_id}/join", json=["x"]).status_code == 400
    assert client.post(f"/api/sessions/{session_id}/heartbeat", json="x").status_code == 400


def test_responses_carry_security_headers(client):
    headers = client.get("/").headers
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert headers["X-Frame-Options"] == "SAMEORIGIN"


def test_finish_endpoint_requires_both_confirmations_and_valid_token(
    client, session_factory, join_factory, taviq_module
):
    session = session_factory()
    session_id = session["id"]
    instructor_token = join_factory(session_id, "instructor")
    monitor_token = join_factory(session_id, "monitor")

    before_confirmation = client.post(
        f"/api/sessions/{session_id}/finish",
        json={"role": "instructor", "token": instructor_token},
    )
    assert before_confirmation.status_code == 409

    taviq_module.sessions[session_id].update(
        ended=True,
        instructor_confirmed_end=True,
        monitor_confirmed_end=True,
    )

    wrong_token = client.post(
        f"/api/sessions/{session_id}/finish",
        json={"role": "instructor", "token": "wrong-token"},
    )
    assert wrong_token.status_code == 403

    finished = client.post(
        f"/api/sessions/{session_id}/finish",
        json={"role": "instructor", "token": instructor_token},
    )
    assert finished.status_code == 200
    assert finished.get_json() == {"success": True, "url": "/"}
    assert taviq_module.sessions[session_id]["closed"] is True

    # Abschluss-API darf mit gültigem Token erneut aufgerufen werden.
    repeated = client.post(
        f"/api/sessions/{session_id}/finish",
        json={"role": "monitor", "token": monitor_token},
    )
    assert repeated.status_code == 200
    assert repeated.get_json()["success"] is True


def test_external_assets_are_pinned_and_integrity_checked():
    """Fremde Skripte dürfen sich nicht unbemerkt ändern."""
    templates = Path(__file__).resolve().parents[1] / "flask-server" / "templates"
    tags = [
        tag
        for template in templates.glob("*.html")
        for tag in re.findall(
            r"<(?:script|link)\b[^>]*https://[^>]*>",
            template.read_text(encoding="utf-8"),
        )
    ]

    assert tags
    for tag in tags:
        assert "@latest" not in tag
        assert 'integrity="sha384-' in tag
        assert 'crossorigin="anonymous"' in tag
