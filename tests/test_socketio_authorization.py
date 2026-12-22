"""Rollenprüfung, Eingabeprüfung und Sitzungstrennung der Socket.IO-Ereignisse."""

from copy import deepcopy
from types import SimpleNamespace

import pytest


LEADS = ("I", "II", "III", "aVR", "aVL", "aVF", "II-long")
VITALS = {"hr": 80, "spo2": 98, "co2": 35, "af": 16, "systolic": 120, "diastolic": 80}


def ecg_record(leads=LEADS, path="M 0 0", vitals=VITALS):
    return {"lead_paths": {lead: path for lead in leads}, "vitals": dict(vitals)}


def received(socket_client):
    """Alle Ereignisse außer der sitzungsübergreifenden Listenaktualisierung."""
    return [
        (event["name"], event["args"][0] if event.get("args") else None)
        for event in socket_client.get_received(namespace="/")
        if event["name"] != "sessions_changed"
    ]


def payloads(socket_client, name):
    return [payload for event, payload in received(socket_client) if event == name]


def send(socket_client, event, *args):
    return socket_client.emit(event, *args, namespace="/", callback=True)


@pytest.fixture
def room(session_factory, join_factory, socket_factory, taviq_module):
    """Erstellt eine Sitzung mit verbundenem Dozenten und Monitor."""

    def create():
        session_id = session_factory()["id"]
        clients = {
            role: socket_factory(session_id, role, join_factory(session_id, role))
            for role in ("instructor", "monitor")
        }
        return SimpleNamespace(
            id=session_id, state=taviq_module.sessions[session_id], **clients
        )

    return create


def set_phase(phase):
    return lambda session: session["pager"].update(phase=phase)


# Ereignis: (berechtigte Rollen, Nutzdaten, Vorbereitung für einen gültigen Aufruf)
EVENTS = {
    "simulation_update": (("instructor",), [{"vitals": {"hr": 1}}], None),
    "etco2_pathology_update": (("instructor",), [{"pathology": "normal"}], None),
    "instructor_event": (("instructor",), [{"title": "Notiz"}], None),
    "pager_alert": (("instructor",), [{"message": "Alarm"}], None),
    "pager_skip": (("instructor",), [], None),
    "simulation_end": (("instructor",), [], None),
    "resus_analysis_countdown_update": (("monitor",), [{"active": True, "remaining": 5}], None),
    "monitor_snapshot": (("monitor",), [{"hr": 80}], None),
    "participant_action": (("monitor",), [{"title": "CPR"}], None),
    "pacer_control": (("monitor",), [{"active": True}], None),
    "ecg_record_save": (("monitor",), [ecg_record()], None),
    "ecg_history_get": (("monitor",), [], None),
    "pager_acknowledge": (("monitor",), [], set_phase("alerting")),
    "pager_continue": (("monitor",), [], set_phase("message")),
    "simulation_end_confirm": (
        ("monitor",), [],
        lambda session: session.update(end_requested=True, instructor_confirmed_end=True),
    ),
    "simulation_finish": (
        ("instructor", "monitor"), [], lambda session: session.update(ended=True)
    ),
    "request_initial_state": (("instructor", "monitor"), [], None),
}

WRONG_ROLE = [
    (event, role)
    for event, (allowed, _, _) in EVENTS.items()
    for role in ("instructor", "monitor")
    if role not in allowed
]
# Diese Handler vergleichen zusätzlich das Token mit dem der Sitzung.
TOKEN_CHECKED = [
    "simulation_update", "instructor_event", "simulation_end", "monitor_snapshot",
    "participant_action", "ecg_record_save", "ecg_history_get",
    "simulation_end_confirm", "simulation_finish", "request_initial_state",
]


def assert_refused(room_, caller, event):
    _, args, prepare = EVENTS[event]
    if prepare:
        prepare(room_.state)
    before = deepcopy(room_.state)
    for socket_client in (room_.instructor, room_.monitor):
        socket_client.get_received(namespace="/")

    result = send(getattr(room_, caller), event, *args)

    assert result["success"] is False
    assert room_.state == before
    assert received(room_.instructor) == []
    assert received(room_.monitor) == []


@pytest.mark.parametrize("event,role", WRONG_ROLE)
def test_event_refuses_wrong_role(room, event, role):
    assert_refused(room(), role, event)


@pytest.mark.parametrize("event", EVENTS)
def test_event_accepts_authorized_role(room, event):
    """Gegenprobe: Ablehnungen oben liegen an der Rolle, nicht am Zustand."""
    current = room()
    allowed, args, prepare = EVENTS[event]
    if prepare:
        prepare(current.state)

    assert send(getattr(current, allowed[0]), event, *args)["success"] is True


@pytest.mark.parametrize("event", EVENTS)
def test_event_refuses_unregistered_socket(room, taviq_module, event):
    current = room()
    taviq_module.socket_clients.clear()
    assert_refused(current, EVENTS[event][0][0], event)


@pytest.mark.parametrize("event", TOKEN_CHECKED)
def test_event_refuses_stale_token(room, event):
    current = room()
    caller = EVENTS[event][0][0]
    current.state["roles"][caller]["token"] = "neu-vergeben"
    assert_refused(current, caller, event)


@pytest.mark.parametrize(
    "event,role",
    [("monitor_snapshot", "monitor"), ("participant_action", "monitor"),
     ("instructor_event", "instructor"), ("simulation_end", "instructor")],
)
def test_documentation_is_frozen_after_simulation_end(room, event, role):
    current = room()
    assert send(current.instructor, "simulation_end")["success"] is True
    assert_refused(current, role, event)


DICT_EVENTS = [
    "simulation_update", "etco2_pathology_update", "instructor_event", "pager_alert",
    "resus_analysis_countdown_update", "monitor_snapshot", "participant_action",
    "pacer_control", "ecg_record_save",
]


@pytest.mark.parametrize("payload", [None, [], "text", 7], ids=["none", "list", "str", "int"])
@pytest.mark.parametrize("event", DICT_EVENTS)
def test_event_refuses_non_object_payload(room, event, payload):
    current = room()
    before = deepcopy(current.state)

    result = send(getattr(current, EVENTS[event][0][0]), event, payload)

    assert result["success"] is False
    assert current.state == before


INVALID_VALUES = {
    "pathology-unknown": ("etco2_pathology_update", {"pathology": "x"}),
    "pathology-missing": ("etco2_pathology_update", {}),
    "countdown-text": ("resus_analysis_countdown_update", {"active": True, "remaining": "x"}),
    "countdown-missing": ("resus_analysis_countdown_update", {"active": True}),
    "pacer-text": ("pacer_control", {"rate": "schnell"}),
    "pacer-list": ("pacer_control", {"current": []}),
    "alert-empty": ("pager_alert", {"message": "   "}),
}


@pytest.mark.parametrize("event,payload", INVALID_VALUES.values(), ids=INVALID_VALUES.keys())
def test_event_refuses_invalid_values(room, event, payload):
    current = room()
    before = deepcopy(current.state)

    assert send(getattr(current, EVENTS[event][0][0]), event, payload)["success"] is False
    assert current.state == before


# ---------------------------------------------------------------- Protokoll

ACTION_ROLES = [("participant_action", "monitor", 500), ("instructor_event", "instructor", 1000)]

INVALID_ACTIONS = {
    "no-title": {},
    "blank-title": {"title": "  "},
    "params-list": {"title": "A", "titleParams": []},
    "param-object": {"title": "A", "titleParams": {"a": {}}},
    "param-infinite": {"title": "A", "titleParams": {"a": float("inf")}},
    "title-key": {"title": "A", "titleKey": "unbekannt"},
    "title-key-type": {"title": "A", "titleKey": 1},
    "category-key": {"title": "A", "categoryKey": "unbekannt"},
    "category-key-type": {"title": "A", "categoryKey": []},
}


@pytest.mark.parametrize("payload", INVALID_ACTIONS.values(), ids=INVALID_ACTIONS.keys())
@pytest.mark.parametrize("event,role,note_limit", ACTION_ROLES)
def test_invalid_log_entries_are_not_stored(room, event, role, note_limit, payload):
    current = room()

    assert send(getattr(current, role), event, payload)["success"] is False
    assert current.state["instructor_events"] == []


@pytest.mark.parametrize("event,role,note_limit", ACTION_ROLES)
def test_log_entries_are_truncated_and_defaulted(room, event, role, note_limit):
    current = room()
    socket_client = getattr(current, role)

    entry = send(socket_client, event, {
        "title": "t" * 200, "category": "c" * 100,
        "note": "n" * 1200, "runtime": "r" * 30,
    })["event"]
    defaults = send(socket_client, event, {"title": "A", "category": " "})["event"]

    assert [len(entry[key]) for key in ("title", "category", "note", "runtime")] == [
        120, 60, note_limit, 12
    ]
    assert defaults["category"] and defaults["runtime"] == "--:--"
    assert current.state["instructor_events"] == [entry, defaults]


def test_monitor_snapshot_truncates_strings_and_accepts_decimal_comma(room):
    current = room()

    send(current.monitor, "monitor_snapshot",
         {"timestamp": "z" * 80, "runtime": "r" * 30, "hr": "88,5", "spo2": "", "co2": []})

    snapshot = current.state["timeline"][-1]
    assert len(snapshot["timestamp"]) == 40
    assert len(snapshot["runtime"]) == 12
    assert (snapshot["hr"], snapshot["spo2"], snapshot["co2"]) == (88.5, None, None)


# ---------------------------------------------------------------- EKG

INVALID_RECORDS = {
    "no-paths": {"vitals": VITALS},
    "paths-type": {"lead_paths": [], "vitals": VITALS},
    "lead-missing": ecg_record(LEADS[:-1]),
    "lead-unknown": ecg_record(LEADS + ("X",)),
    "path-type": ecg_record(path=1),
    "path-too-long": ecg_record(path="M" * 12001),
    "total-too-long": ecg_record(LEADS + ("V1", "V2", "V3", "V4", "V5", "V6"), "M" * 7693),
    "no-vitals": {"lead_paths": ecg_record()["lead_paths"]},
    "vital-missing": ecg_record(vitals={"hr": 1}),
    "vital-text": ecg_record(vitals={**VITALS, "hr": "x"}),
    "vital-none": ecg_record(vitals={**VITALS, "af": None}),
    "vital-high": ecg_record(vitals={**VITALS, "hr": 1001}),
    "vital-low": ecg_record(vitals={**VITALS, "co2": -1001}),
}


@pytest.mark.parametrize("record", INVALID_RECORDS.values(), ids=INVALID_RECORDS.keys())
def test_invalid_ecg_records_are_not_stored(room, record):
    current = room()

    assert send(current.monitor, "ecg_record_save", record)["success"] is False
    assert current.state["ecg_records"] == []


def test_ecg_record_at_limits_is_stored_and_sent_only_to_saving_monitor(room):
    current = room()
    record = ecg_record(
        LEADS + ("V1", "V2", "V3", "V4", "V5", "V6"),
        "M" * 7333,
        {**VITALS, "hr": 1000, "co2": -1000},
    )
    # Längste zulässige Einzelkurve und genau 100000 Zeichen insgesamt.
    record["lead_paths"].update({"I": "M" * 12000, "II": "M" * 7337})

    result = send(current.monitor, "ecg_record_save", record)

    assert result["success"] is True
    assert current.state["ecg_records"] == [result["record"]]
    assert payloads(current.monitor, "ecg_history")[-1]["records"] == [result["record"]]
    assert received(current.instructor) == []


# ---------------------------------------------------------------- Weiterleitungen


@pytest.mark.parametrize("pathology", ["normal", "obstruction", "cuff_leak", "patient_effort"])
def test_etco2_pathology_is_forwarded_to_monitor(room, pathology):
    current = room()

    send(current.instructor, "etco2_pathology_update", {"pathology": pathology})

    assert payloads(current.monitor, "etco2_pathology_update") == [{"pathology": pathology}]


@pytest.mark.parametrize(
    "active,remaining,expected",
    [(True, 30, 30.0), (True, "12.5", 12.5), (True, -5, 0.0), (True, 999, 120.0),
     (False, 30, None), ("yes", 30, None)],
)
def test_resus_countdown_is_clamped_and_forwarded(room, active, remaining, expected):
    current = room()

    send(current.monitor, "resus_analysis_countdown_update",
         {"active": active, "remaining": remaining})

    assert payloads(current.instructor, "resus_analysis_countdown") == [
        {"active": active is True, "remaining": expected}
    ]


# ---------------------------------------------------------------- Pager und Abschluss


@pytest.mark.parametrize(
    "alert_id,expected", [("aktuell", "message"), ("veraltet", "alerting")]
)
def test_pager_timeout_only_ends_matching_alert(
    room, taviq_module, monkeypatch, alert_id, expected
):
    current = room()
    current.state["pager"].update(phase="alerting", alert_id="aktuell")
    pauses = []
    monkeypatch.setattr(taviq_module.socketio, "sleep", pauses.append)

    taviq_module.pager_timeout(current.id, alert_id)

    assert pauses == [taviq_module.PAGER_DURATION]
    assert current.state["pager"]["phase"] == expected
    if expected == "message":
        assert payloads(current.monitor, "pager_state")[-1]["phase"] == "message"


def test_pager_timeout_ignores_unknown_session(room, taviq_module, monkeypatch):
    current = room()
    monkeypatch.setattr(taviq_module.socketio, "sleep", lambda seconds: None)

    taviq_module.pager_timeout("SIM-MISSING1", "x")

    assert received(current.monitor) == []


def test_pager_skip_starts_timer_and_restores_monitor_state_once(room):
    current = room()

    assert send(current.instructor, "pager_skip")["success"] is True

    events = dict(received(current.monitor))
    assert events["pager_state"]["phase"] == "monitor"
    assert events["simulation_update"] == current.state["simulation_state"]
    started = current.state["timer_started_at"]
    assert started is not None
    assert send(current.instructor, "pager_skip")["success"] is False
    assert current.state["timer_started_at"] == started


def test_second_pager_alert_is_refused_and_message_is_truncated(room):
    current = room()

    assert send(current.instructor, "pager_alert", {"message": "m" * 700})["success"] is True
    assert send(current.instructor, "pager_alert", {"message": "neu"})["success"] is False
    assert current.state["pager"]["message"] == "m" * 500


@pytest.mark.parametrize("confirmed", [True, False], ids=["both", "monitor-only"])
def test_end_confirmation_opens_report_only_after_both_sides(room, confirmed):
    current = room()
    current.state.update(end_requested=True, instructor_confirmed_end=confirmed)

    result = send(current.monitor, "simulation_end_confirm")

    assert result["success"] is confirmed
    ready = payloads(current.instructor, "simulation_report_ready")
    if confirmed:
        assert result["url"] == f"/auswertung/{current.id}?role=monitor"
        assert ready == [{"url": f"/auswertung/{current.id}?role=instructor"}]
    else:
        assert ready == []


def test_end_confirmation_without_request_is_refused(room):
    current = room()

    assert send(current.monitor, "simulation_end_confirm")["success"] is False
    assert current.state["ended"] is False


@pytest.mark.parametrize("role", ["instructor", "monitor"])
def test_finish_closes_session_for_both_roles(room, role):
    current = room()
    assert send(getattr(current, role), "simulation_finish")["success"] is False
    send(current.instructor, "simulation_end")

    assert send(getattr(current, role), "simulation_finish") == {"success": True, "url": "/"}

    assert current.state["closed"] is True
    for socket_client in (current.instructor, current.monitor):
        assert payloads(socket_client, "session_closed") == [
            {"session_id": current.id, "url": "/"}
        ]


def test_deleting_session_notifies_and_deauthorizes_clients(room, client, join_factory):
    current = room()
    current.state["roles"]["monitor"] = None

    assert client.delete(f"/api/sessions/{current.id}").status_code == 200

    assert payloads(current.instructor, "session_closed") == [{"session_id": current.id}]
    assert send(current.instructor, "simulation_update", {})["success"] is False


def test_releasing_stale_monitor_disconnects_its_socket(room, client, taviq_module):
    current = room()
    current.state["roles"]["monitor"]["last_seen"] -= taviq_module.ROLE_TIMEOUT + 5
    token = current.state["roles"]["instructor"]["token"]

    response = client.post(
        f"/api/sessions/{current.id}/release-monitor", json={"token": token}
    )

    assert response.get_json() == {"success": True, "released": True}
    assert current.monitor.is_connected(namespace="/") is False
    assert current.instructor.is_connected(namespace="/") is True


# ---------------------------------------------------------------- Sitzungstrennung


def test_events_never_reach_another_session(room):
    first, second = room(), room()
    untouched = deepcopy(second.state)

    steps = [
        ("instructor", "simulation_update", [{"vitals": {"hr": 99}}]),
        ("instructor", "etco2_pathology_update", [{"pathology": "normal"}]),
        ("instructor", "instructor_event", [{"title": "A"}]),
        ("instructor", "pager_alert", [{"message": "A"}]),
        ("monitor", "pager_acknowledge", []),
        ("monitor", "pager_continue", []),
        ("monitor", "participant_action", [{"title": "B"}]),
        ("monitor", "pacer_control", [{"active": True, "capture": True}]),
        ("monitor", "resus_analysis_countdown_update", [{"active": False}]),
        ("monitor", "monitor_snapshot", [{"hr": 1}]),
        ("monitor", "ecg_record_save", [ecg_record()]),
        ("monitor", "request_initial_state", []),
        ("instructor", "simulation_end", []),
        ("instructor", "simulation_finish", []),
    ]
    for role, event, args in steps:
        assert send(getattr(first, role), event, *args)["success"] is True, event

    assert received(first.monitor)
    assert received(second.instructor) == []
    assert received(second.monitor) == []
    assert second.state == untouched
