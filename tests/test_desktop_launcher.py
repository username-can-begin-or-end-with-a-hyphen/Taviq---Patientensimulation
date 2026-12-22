"""Tests für den Desktop-Launcher, ohne Fenster, externes Netz und echtes Home-Verzeichnis."""

import contextlib
import json
import logging
import queue
import socket
import sys
import threading
import types
import urllib.error
from pathlib import Path
from unittest.mock import MagicMock, Mock

import pytest

import desktop_launcher as launcher
from desktop_launcher import stop_server_process


LOGGER_NAMES = ("", "werkzeug", "engineio", "socketio", "flask.app", "webview")


@pytest.fixture(autouse=True)
def isolated_home(monkeypatch, tmp_path):
    """Lenkt Home und alle Konfigurationsvariablen in das temporäre Verzeichnis."""
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: home))
    for name in ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME"):
        monkeypatch.setenv(name, str(home))
    monkeypatch.delenv("TAVIQ_PORT", raising=False)
    return home


@contextlib.contextmanager
def restored_logging():
    """Stellt Streams, Exception-Hooks und Logger nach Eingriffen des Launchers wieder her."""
    streams = sys.stdout, sys.stderr, sys.excepthook, threading.excepthook
    loggers = [logging.getLogger(name) for name in LOGGER_NAMES]
    states = [(logger, logger.level, list(logger.handlers)) for logger in loggers]
    try:
        yield
    finally:
        sys.stdout, sys.stderr, sys.excepthook, threading.excepthook = streams
        logging.captureWarnings(False)
        for logger, level, handlers in states:
            for handler in logger.handlers:
                if handler not in handlers:
                    handler.close()
            logger.handlers[:] = handlers
            logger.setLevel(level)


@pytest.fixture
def fake_tk(monkeypatch):
    """Ersetzt tkinter vollständig, damit nie ein echtes Fenster entsteht."""
    tk = types.ModuleType("tkinter")
    tk.Tk = MagicMock()
    tk.ttk = MagicMock()
    tk.messagebox = MagicMock()
    monkeypatch.setitem(sys.modules, "tkinter", tk)
    monkeypatch.setitem(sys.modules, "tkinter.ttk", tk.ttk)
    monkeypatch.setitem(sys.modules, "tkinter.messagebox", tk.messagebox)
    return tk


def test_stop_server_process_terminates_and_closes_process():
    process = Mock(pid=1234)
    process.is_alive.side_effect = [True, False]

    stop_server_process(process, logging.getLogger("test.desktop_launcher"))

    process.terminate.assert_called_once_with()
    process.join.assert_called_once_with(timeout=10)
    process.kill.assert_not_called()
    process.close.assert_called_once_with()


def test_stop_server_process_kills_process_that_does_not_stop():
    process = Mock(pid=1234)
    process.is_alive.side_effect = [True, True, False]

    stop_server_process(process, logging.getLogger("test.desktop_launcher"))

    process.terminate.assert_called_once_with()
    process.join.assert_any_call(timeout=10)
    process.kill.assert_called_once_with()
    process.join.assert_called_with()
    process.close.assert_called_once_with()


def test_stop_server_process_ignores_never_started_process():
    process = Mock(pid=None)
    stop_server_process(process, logging.getLogger("test.desktop_launcher"))
    assert process.method_calls == [], "Nie gestarteter Prozess wurde angefasst"


def test_roots_in_source_mode(monkeypatch):
    monkeypatch.delattr(sys, "frozen", raising=False)
    project = Path(launcher.__file__).resolve().parent
    assert launcher.resource_root() == project
    assert launcher.writable_app_root() == project


@pytest.mark.parametrize("has_meipass", [True, False], ids=["meipass", "no-meipass"])
def test_roots_in_frozen_mode(monkeypatch, tmp_path, has_meipass):
    executable = tmp_path.resolve() / "dist" / "TAVIQ.exe"
    bundle = tmp_path / "bundle"
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    monkeypatch.setattr(sys, "executable", str(executable))
    if has_meipass:
        monkeypatch.setattr(sys, "_MEIPASS", str(bundle), raising=False)
    else:
        monkeypatch.delattr(sys, "_MEIPASS", raising=False)

    assert launcher.resource_root() == (bundle if has_meipass else executable.parent)
    assert launcher.writable_app_root() == executable.parent


@pytest.mark.parametrize(
    "stream_writes, expected",
    [
        (["Hal", "lo\nWelt\n"], ["Hallo", "Welt"]),
        (["\n   \n", "A  \r\n"], ["A"]),
        (["ohne Umbruch"], []),
    ],
    ids=["buffers-partial-lines", "skips-blank-lines", "keeps-incomplete-line"],
)
def test_stream_to_logger_buffers_lines(stream_writes, expected):
    logger = Mock()
    stream = launcher.StreamToLogger(logger, logging.INFO)
    for text in stream_writes:
        assert stream.write(text) == len(text)
    assert [c.args[1] for c in logger.log.call_args_list] == expected


def test_stream_to_logger_flush_emits_rest_once():
    logger = Mock()
    stream = launcher.StreamToLogger(logger, logging.ERROR)
    assert stream.write("") == 0
    stream.write("Rest ")
    stream.flush()
    stream.flush()
    stream.write("  ")
    stream.flush()
    logger.log.assert_called_once_with(logging.ERROR, "Rest")
    assert stream.isatty() is False


@pytest.mark.parametrize("writable", [True, False], ids=["next-to-app", "fallback"])
def test_configure_logging_writes_log_and_installs_hooks(
    monkeypatch, tmp_path, isolated_home, writable
):
    app_root = tmp_path / "app"
    app_root.mkdir()
    if not writable:
        (app_root / "Logs").write_text("Datei statt Ordner", encoding="utf-8")
    monkeypatch.setattr(launcher, "writable_app_root", lambda: app_root)
    expected = app_root / "Logs" if writable else isolated_home / "TAVIQ" / "Logs"

    with restored_logging():
        assert launcher.configure_logging() == expected
        print("Ausgabe über print")
        sys.excepthook(KeyboardInterrupt, KeyboardInterrupt(), None)
        sys.excepthook(RuntimeError, RuntimeError("Hauptfehler"), None)
        threading.excepthook(types.SimpleNamespace(
            exc_type=RuntimeError, exc_value=RuntimeError("Threadfehler"), exc_traceback=None
        ))
        for handler in logging.getLogger().handlers:
            handler.flush()
        log = (expected / "taviq.log").read_text(encoding="utf-8")

    for text in ("TAVIQ wird gestartet", "Ausgabe über print", "Hauptfehler", "Threadfehler"):
        assert text in log, f"{text!r} fehlt in der Logdatei"
    assert "KeyboardInterrupt" not in log
    assert not (expected / ".write-test").exists()


@pytest.mark.parametrize(
    "platform, variable, default",
    [
        ("win32", "APPDATA", ("AppData", "Roaming")),
        ("darwin", None, ("Library", "Application Support")),
        ("linux", "XDG_CONFIG_HOME", (".config",)),
    ],
    ids=["windows", "macos", "linux"],
)
def test_config_file_path_per_platform(
    monkeypatch, tmp_path, isolated_home, platform, variable, default
):
    monkeypatch.setattr(sys, "platform", platform)
    for name in ("APPDATA", "XDG_CONFIG_HOME"):
        monkeypatch.delenv(name)
    tail = Path("TAVIQ") / "taviq_config.json"
    assert launcher.config_file_path() == isolated_home.joinpath(*default) / tail

    custom = tmp_path / "custom"
    for name in ("APPDATA", "XDG_CONFIG_HOME"):
        monkeypatch.setenv(name, str(custom))
    base = custom if variable else isolated_home.joinpath(*default)
    assert launcher.config_file_path() == base / tail


@pytest.fixture
def config_path(monkeypatch, tmp_path):
    path = tmp_path / "config" / "taviq_config.json"
    monkeypatch.setattr(launcher, "config_file_path", lambda: path)
    return path


def write_config(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def test_load_port_creates_default_file(config_path):
    assert launcher.load_configured_port() == (launcher.DEFAULT_PORT, config_path)
    assert json.loads(config_path.read_text(encoding="utf-8")) == {"port": launcher.DEFAULT_PORT}


@pytest.mark.parametrize(
    "content, port",
    [('{"port": 1024}', 1024), ('{"port": "65535"}', 65535), ("{}", launcher.DEFAULT_PORT)],
    ids=["lower-bound", "upper-bound-string", "missing-key"],
)
def test_load_port_reads_file(config_path, content, port):
    write_config(config_path, content)
    assert launcher.load_configured_port()[0] == port


def test_load_port_environment_has_priority_and_skips_file(monkeypatch, config_path):
    write_config(config_path, "kaputt")
    monkeypatch.setenv("TAVIQ_PORT", "8123")
    assert launcher.load_configured_port() == (8123, config_path)
    assert config_path.read_text(encoding="utf-8") == "kaputt"


@pytest.mark.parametrize(
    "content, message",
    [
        ("{kaputt", "nicht gelesen"),
        ("[5000]", "nicht gelesen"),
        ('{"port": "abc"}', "ganze Zahl"),
        ('{"port": 5000.5}', "ganze Zahl"),
        ('{"port": null}', "ganze Zahl"),
        ('{"port": 1023}', "zwischen"),
        ('{"port": 65536}', "zwischen"),
    ],
    ids=["broken-json", "not-an-object", "text", "float", "null", "too-low", "too-high"],
)
def test_load_port_rejects_invalid_config(config_path, content, message):
    write_config(config_path, content)
    with pytest.raises(ValueError, match=message):
        launcher.load_configured_port()


@pytest.mark.parametrize("value", ["", "abc", "1023", "65536"], ids=repr)
def test_load_port_rejects_invalid_environment(monkeypatch, config_path, value):
    monkeypatch.setenv("TAVIQ_PORT", value)
    with pytest.raises(ValueError):
        launcher.load_configured_port()


def test_ensure_port_available_with_real_loopback_socket(monkeypatch):
    # Produktiv gilt HOST = 0.0.0.0; hier Loopback, damit sich alle Plattformen gleich verhalten.
    assert launcher.HOST == "0.0.0.0", "iPads brauchen die Bindung an alle Schnittstellen"
    monkeypatch.setattr(launcher, "HOST", "127.0.0.1")
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        with pytest.raises(OSError, match=f"TCP-Port {port} ist bereits belegt"):
            launcher.ensure_port_available(port)
    launcher.ensure_port_available(port)


def test_ensure_port_available_passes_on_other_errors(monkeypatch):
    probe = MagicMock()
    probe.__enter__.return_value.bind.side_effect = OSError(13, "verboten")
    monkeypatch.setattr(launcher.socket, "socket", Mock(return_value=probe))
    with pytest.raises(OSError, match="verboten"):
        launcher.ensure_port_available(5000)


@pytest.mark.parametrize(
    "existing, expected",
    [
        (None, {"port": 8080}),
        ('{"port": 5000, "name": "Übung"}', {"port": 8080, "name": "Übung"}),
        ("{kaputt", {"port": 8080}),
        ("[1, 2]", {"port": 8080}),
    ],
    ids=["new-file", "keeps-other-keys", "broken-json", "not-an-object"],
)
def test_save_configured_port(config_path, existing, expected):
    if existing is not None:
        write_config(config_path, existing)
    launcher.save_configured_port(config_path, 8080)
    assert json.loads(config_path.read_text(encoding="utf-8")) == expected
    assert [p.name for p in config_path.parent.iterdir()] == [config_path.name], (
        "Temporärdatei blieb liegen"
    )


@pytest.mark.parametrize(
    "error, expected",
    [(None, "192.168.1.20"), (OSError("offline"), "Nicht ermittelbar")],
    ids=["online", "offline"],
)
def test_get_lan_ip(monkeypatch, error, expected):
    probe = Mock()
    probe.connect.side_effect = error
    probe.getsockname.return_value = ("192.168.1.20", 50000)
    monkeypatch.setattr(launcher.socket, "socket", Mock(return_value=probe))
    assert launcher.get_lan_ip() == expected
    probe.close.assert_called_once_with()


def response(status):
    result = MagicMock()
    result.__enter__.return_value.status = status
    return result


@pytest.mark.parametrize(
    "outcomes, ready, sleeps",
    [
        ([response(200)], True, 0),
        ([urllib.error.URLError("noch nicht"), OSError(), response(200)], True, 2),
        ([response(204)], False, 0),
        ([urllib.error.URLError("nie")] * 10, False, 4),
    ],
    ids=["ready", "retry-then-ready", "wrong-status", "timeout"],
)
def test_wait_until_ready(monkeypatch, outcomes, ready, sleeps):
    clock = [0.0]
    slept = []

    def sleep(seconds):
        slept.append(seconds)
        clock[0] += seconds

    monkeypatch.setattr(
        launcher, "time", types.SimpleNamespace(monotonic=lambda: clock[0], sleep=sleep)
    )
    urlopen = Mock(side_effect=outcomes)
    monkeypatch.setattr(launcher.urllib.request, "urlopen", urlopen)

    assert launcher.wait_until_ready(5123, timeout=1.0) is ready
    assert len(slept) == sleeps
    urlopen.assert_called_with("http://127.0.0.1:5123/", timeout=1)


def test_run_server_process_configures_app_and_starts_server(monkeypatch, tmp_path):
    backend = types.ModuleType("main")
    backend.app = MagicMock()
    backend.socketio = Mock()
    monkeypatch.setitem(sys.modules, "main", backend)
    monkeypatch.setattr(sys, "path", list(sys.path))
    monkeypatch.setattr(launcher, "resource_root", lambda: tmp_path)
    log_queue = queue.Queue()

    with restored_logging():
        launcher.run_server_process(5123, log_queue)
        assert sys.path[0] == str(tmp_path / "flask-server")

    backend.app.config.update.assert_called_once_with(
        DEBUG=False, TESTING=False, PROPAGATE_EXCEPTIONS=False
    )
    backend.socketio.run.assert_called_once_with(
        backend.app, host=launcher.HOST, port=5123,
        debug=False, use_reloader=False, allow_unsafe_werkzeug=True,
    )
    assert "Serverstart" in log_queue.get_nowait().getMessage()


@pytest.mark.parametrize("fails", [False, True], ids=["shown", "dialog-fails"])
def test_show_error_never_raises(fake_tk, caplog, fails):
    if fails:
        fake_tk.Tk.side_effect = RuntimeError("kein Display")
    launcher.show_error("Meldung")
    if fails:
        assert "Fehlerdialog konnte nicht angezeigt werden" in caplog.text
    else:
        fake_tk.messagebox.showerror.assert_called_once_with(launcher.APP_TITLE, "Meldung")


def test_choose_replacement_port_without_free_port(monkeypatch, fake_tk):
    ensure = Mock(side_effect=OSError("belegt"))
    show_error = Mock()
    monkeypatch.setattr(launcher, "ensure_port_available", ensure)
    monkeypatch.setattr(launcher, "show_error", show_error)
    current = launcher.REPLACEMENT_PORTS[0]

    assert launcher.choose_replacement_port(current) is None
    assert [c.args[0] for c in ensure.call_args_list] == list(launcher.REPLACEMENT_PORTS[1:])
    assert "keiner der vorgesehenen Ersatzports" in show_error.call_args.args[0]
    fake_tk.Tk.assert_not_called()


def test_choose_replacement_port_without_tkinter(monkeypatch):
    monkeypatch.setitem(sys.modules, "tkinter", None)
    show_error = Mock()
    monkeypatch.setattr(launcher, "show_error", show_error)
    assert launcher.choose_replacement_port(5000) is None
    show_error.assert_called_once()


class Event:
    """Minimaler Ersatz für die Ereignisliste von pywebview."""

    def __init__(self):
        self.handlers = []

    def __iadd__(self, handler):
        self.handlers.append(handler)
        return self


@pytest.fixture
def main_env(monkeypatch, tmp_path, fake_tk):
    """Ersetzt alle Außenwirkungen von main() durch Attrappen."""
    (tmp_path / "flask-server").mkdir()
    monkeypatch.setattr(sys, "path", list(sys.path))
    # Sichert den Wert, den main() selbst in die Umgebung schreibt.
    monkeypatch.setenv("TAVIQ_PORT", "5000")
    env = types.SimpleNamespace(
        configure_logging=Mock(),
        resource_root=Mock(return_value=tmp_path),
        load_configured_port=Mock(return_value=(5000, tmp_path / "taviq_config.json")),
        ensure_port_available=Mock(),
        choose_replacement_port=Mock(return_value=8080),
        save_configured_port=Mock(),
        show_error=Mock(),
        wait_until_ready=Mock(return_value=True),
        get_lan_ip=Mock(return_value="192.168.1.20"),
        stop_server_process=Mock(),
        QueueListener=Mock(),
    )
    for name, mock in vars(env).items():
        monkeypatch.setattr(launcher, name, mock)
    env.context = MagicMock()
    monkeypatch.setattr(launcher.multiprocessing, "get_context", Mock(return_value=env.context))
    env.webview = types.ModuleType("webview")
    env.window = types.SimpleNamespace(events=types.SimpleNamespace(closing=Event()))
    env.webview.create_window = Mock(return_value=env.window)
    env.webview.start = Mock()
    monkeypatch.setitem(sys.modules, "webview", env.webview)
    env.tk = fake_tk
    return env


def assert_cleaned_up(env):
    env.stop_server_process.assert_called_once()
    env.QueueListener.return_value.stop.assert_called_once_with()
    env.context.Queue.return_value.close.assert_called_once_with()


def test_main_regular_run_and_close_confirmation(main_env):
    assert launcher.main() == 0
    assert launcher.os.environ["TAVIQ_PORT"] == "5000"
    assert main_env.context.Process.call_args.kwargs["args"][0] == 5000
    assert main_env.webview.create_window.call_args.args[1] == "http://127.0.0.1:5000/"
    main_env.show_error.assert_not_called()
    assert_cleaned_up(main_env)

    confirm_close = main_env.window.events.closing.handlers[0]
    for answer in (True, False):
        main_env.tk.messagebox.askyesno.return_value = answer
        assert confirm_close() is answer
    main_env.tk.Tk.side_effect = RuntimeError("kein Display")
    assert confirm_close() is False, "Im Fehlerfall darf die App nicht schließen"


def test_main_uses_and_saves_replacement_port(main_env):
    main_env.ensure_port_available.side_effect = [OSError("belegt"), None]
    assert launcher.main() == 0
    main_env.save_configured_port.assert_called_once_with(
        main_env.load_configured_port.return_value[1], 8080
    )
    assert launcher.os.environ["TAVIQ_PORT"] == "8080"
    assert main_env.context.Process.call_args.kwargs["args"][0] == 8080


@pytest.mark.parametrize(
    "scenario", ["missing-server-dir", "invalid-config", "selection-cancelled", "save-fails"]
)
def test_main_aborts_before_starting_server(main_env, tmp_path, scenario):
    if scenario == "missing-server-dir":
        (tmp_path / "flask-server").rmdir()
    elif scenario == "invalid-config":
        main_env.load_configured_port.side_effect = ValueError("kaputt")
    else:
        main_env.ensure_port_available.side_effect = [OSError("belegt"), None]
        if scenario == "selection-cancelled":
            main_env.choose_replacement_port.return_value = None
        else:
            main_env.save_configured_port.side_effect = OSError("schreibgeschützt")

    assert launcher.main() == 1
    main_env.context.Process.assert_not_called()
    assert main_env.show_error.call_count == (0 if scenario == "selection-cancelled" else 1)


@pytest.mark.parametrize(
    "scenario, message",
    [
        ("not-ready", "nicht gestartet"),
        ("process-fails", "Serverprozess"),
        ("window-fails", "Fenster"),
    ],
)
def test_main_reports_startup_failure_and_cleans_up(main_env, scenario, message):
    if scenario == "not-ready":
        main_env.wait_until_ready.return_value = False
    elif scenario == "process-fails":
        main_env.context.Process.return_value.start.side_effect = OSError("spawn")
    else:
        main_env.webview.start.side_effect = RuntimeError("WebView fehlt")

    assert launcher.main() == 1
    assert message in main_env.show_error.call_args.args[0]
    assert_cleaned_up(main_env)
