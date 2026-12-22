"""Gemeinsame Fixtures für die TAVIQ-Test-Suite."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest


PROJECT_ROOT = Path(__file__).resolve().parents[1]
SERVER_DIR = PROJECT_ROOT / "flask-server"

if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))


@pytest.fixture
def taviq_module(monkeypatch, tmp_path):
    """Importiert das echte Backend und isoliert Sitzungen, Konfiguration und Fallvorlagen."""
    import main as taviq

    # Kein Test darf Vorlagen im Projektordner lesen, ändern oder löschen.
    monkeypatch.setitem(
        taviq.app.config, "CASE_TEMPLATE_DIR", str(tmp_path / "standard-vorlagen")
    )
    monkeypatch.setitem(
        taviq.app.config, "LEGACY_CASE_TEMPLATE_DIR", str(tmp_path / "alte-vorlagen")
    )
    # Der Pager-Timer liefe sonst 30 Sekunden im Hintergrund in spätere Tests hinein.
    monkeypatch.setattr(taviq.socketio, "start_background_task", lambda *a, **k: None)

    with taviq.sessions_lock:
        taviq.sessions.clear()
        taviq.socket_clients.clear()

    yield taviq

    with taviq.sessions_lock:
        taviq.sessions.clear()
        taviq.socket_clients.clear()


@pytest.fixture
def app(taviq_module, monkeypatch):
    """Die echte Flask-Anwendung mit aktivierter Testkonfiguration."""
    monkeypatch.setitem(taviq_module.app.config, "TESTING", True)
    monkeypatch.setitem(taviq_module.app.config, "SECRET_KEY", "taviq-test-secret")
    return taviq_module.app


@pytest.fixture
def client(app):
    return app.test_client()


@pytest.fixture
def session_factory(client):
    """Erstellt eine Sitzung und gibt deren JSON-Daten zurück."""

    def create(name="Testsimulation", description="Automatisierter Test"):
        response = client.post(
            "/api/sessions",
            json={"name": name, "description": description},
        )
        assert response.status_code == 201, response.get_json()
        return response.get_json()

    return create


@pytest.fixture
def join_factory(client):
    """Reserviert eine Sitzungsrolle und gibt deren Token zurück."""

    def join(session_id, role):
        response = client.post(
            f"/api/sessions/{session_id}/join",
            json={"role": role},
        )
        assert response.status_code == 200, response.get_json()
        return response.get_json()["token"]

    return join


@pytest.fixture
def socket_factory(app):
    """Erzeugt authentifizierte Socket.IO-Testclients und trennt sie danach."""
    import main as taviq

    clients = []

    def connect(session_id, role, token):
        socket_client = taviq.socketio.test_client(
            app,
            namespace="/",
            auth={
                "session_id": session_id,
                "role": role,
                "token": token,
            },
        )
        clients.append(socket_client)
        return socket_client

    yield connect

    for socket_client in clients:
        if socket_client.is_connected(namespace="/"):
            socket_client.disconnect(namespace="/")
