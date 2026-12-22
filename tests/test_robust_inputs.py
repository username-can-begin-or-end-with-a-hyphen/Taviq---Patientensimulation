"""Regressionstests für Eingaben, die früher zu Serverfehlern oder falschen Daten führten."""

import pytest


@pytest.mark.parametrize("value", ["120/²", "²/80", "9" * 5000 + "/80", 120, "120"])
def test_invalid_blood_pressure_is_rejected_without_server_error(
    client, taviq_module, monkeypatch, tmp_path, value
):
    monkeypatch.setitem(taviq_module.app.config, "CASE_TEMPLATE_DIR", str(tmp_path))
    response = client.post(
        "/api/case-templates", json={"name": "Fall", "startwerte": {"blutdruck": value}}
    )
    assert response.status_code == 400
    assert response.get_json()["error_code"] == "invalid_blood_pressure"


def test_one_broken_template_does_not_hide_the_others(
    client, taviq_module, monkeypatch, tmp_path
):
    monkeypatch.setitem(taviq_module.app.config, "CASE_TEMPLATE_DIR", str(tmp_path))
    (tmp_path / "Gut.bp").write_text('{"name": "Gut"}', encoding="utf-8")
    (tmp_path / "Defekt.bp").write_text(
        '{"name": "Defekt", "startwerte": {"blutdruck": "120/²"}}', encoding="utf-8"
    )
    response = client.get("/api/case-templates")
    assert response.status_code == 200
    assert [item["name"] for item in response.get_json()["templates"]] == ["Gut"]
    assert [item["file"] for item in response.get_json()["errors"]] == ["Defekt.bp"]


@pytest.mark.parametrize("pathology", [[], {}, None, 1])
def test_invalid_etco2_pathology_is_rejected(
    session_factory, join_factory, socket_factory, pathology
):
    session_id = session_factory()["id"]
    token = join_factory(session_id, "instructor")
    instructor = socket_factory(session_id, "instructor", token)
    result = instructor.emit(
        "etco2_pathology_update", {"pathology": pathology}, callback=True
    )
    assert result["success"] is False


def test_pacer_does_not_change_a_finished_report(
    session_factory, join_factory, socket_factory, taviq_module
):
    session_id = session_factory()["id"]
    clients = {
        role: socket_factory(session_id, role, join_factory(session_id, role))
        for role in ("instructor", "monitor")
    }
    assert clients["instructor"].emit("simulation_end", callback=True)["success"] is True
    result = clients["monitor"].emit(
        "pacer_control", {"active": True, "capture": True}, callback=True
    )
    assert result["success"] is False
    assert taviq_module.sessions[session_id]["instructor_events"] == []
