"""Unit-Tests für kleine, isolierte Backend-Funktionen."""


def test_merge_simulation_state_merges_nested_values(taviq_module):
    old_state = {
        "vitals": {"hr": 80, "spo2": 98, "bp": {"sys": 120, "dia": 80}},
        "visibility": {"ecg": True, "spo2": False},
        "history": [1, 2],
    }
    new_state = {
        "vitals": {"hr": 110, "bp": {"sys": 90}},
        "visibility": {"spo2": True},
        "history": [3],
    }

    merged = taviq_module.merge_simulation_state(old_state, new_state)

    assert merged == {
        "vitals": {"hr": 110, "spo2": 98, "bp": {"sys": 90, "dia": 80}},
        "visibility": {"ecg": True, "spo2": True},
        "history": [3],
    }
    # Die Funktion darf weder Eingabedaten noch verschachtelte Werte verändern.
    assert old_state["vitals"]["hr"] == 80
    assert old_state["vitals"]["bp"]["sys"] == 120
    assert new_state["vitals"] == {"hr": 110, "bp": {"sys": 90}}


def test_merge_simulation_state_returns_copy_for_invalid_update(taviq_module):
    old_state = {"vitals": {"hr": 75}}

    merged = taviq_module.merge_simulation_state(old_state, None)

    assert merged == old_state
    assert merged is not old_state
    assert merged["vitals"] is not old_state["vitals"]


def test_session_to_dict_exposes_role_status_but_not_tokens(taviq_module):
    session = {
        "id": "SIM-12345678",
        "name": "Reanimation",
        "description": "Testfall",
        "monitor_type": "lb15",
        "created_at": "2026-11-10T12:00:00+00:00",
        "roles": {
            "instructor": {"token": "secret-instructor-token"},
            "monitor": None,
        },
    }

    result = taviq_module.session_to_dict(session)

    assert result == {
        "id": "SIM-12345678",
        "name": "Reanimation",
        "description": "Testfall",
        "monitor_type": "lb15",
        "created_at": "2026-11-10T12:00:00+00:00",
        "instructor": True,
        "monitor": False,
        "instructor_connected": False,
        "monitor_connected": False,
    }
    assert "token" not in result
    assert "secret-instructor-token" not in repr(result)


def test_get_socket_room_uses_session_specific_room_name(taviq_module):
    assert taviq_module.get_socket_room("SIM-ABC12345") == "simulation_SIM-ABC12345"


def test_get_pager_state_returns_current_session_values(taviq_module):
    session = {
        "pager": {"phase": "alerting", "message": "Kritischer Alarm"},
        "timer_started_at": 1234.5,
    }

    result = taviq_module.get_pager_state(session)

    assert result == {
        "phase": "alerting",
        "message": "Kritischer Alarm",
        "duration": taviq_module.PAGER_DURATION,
        "timer_started_at": 1234.5,
    }


def test_cleanup_sessions_does_not_release_reserved_roles(taviq_module):
    session = {
        "roles": {
            "instructor": {"token": "instructor", "last_seen": 0},
            "monitor": {"token": "monitor", "last_seen": 0},
        }
    }
    taviq_module.sessions["SIM-TEST1234"] = session

    changed = taviq_module.cleanup_sessions()

    assert changed is False
    assert session["roles"]["instructor"] is not None
    assert session["roles"]["monitor"] is not None


def test_cleanup_sessions_removes_closed_sessions_after_retention(
    taviq_module, monkeypatch
):
    now = 1000.0
    monkeypatch.setattr(taviq_module, "current_time", lambda: now)
    taviq_module.sessions["SIM-CLOSED"] = {"closed": True}
    taviq_module.sessions["SIM-OPEN"] = {"closed": False}

    taviq_module.cleanup_sessions()
    assert set(taviq_module.sessions) == {"SIM-CLOSED", "SIM-OPEN"}

    now += taviq_module.CLOSED_SESSION_RETENTION + 1
    taviq_module.cleanup_sessions()
    assert set(taviq_module.sessions) == {"SIM-OPEN"}
