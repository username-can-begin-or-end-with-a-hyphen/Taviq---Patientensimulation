# TAVIQ – Automatisierte Tests

Die Tests verwenden die bereits vorhandene Build-Umgebung `.build-venv`.
Es wird **keine zusätzliche virtuelle Umgebung** erstellt.

## Voraussetzungen

- Das vollständige TAVIQ-Projekt
- Eine vorhandene `.build-venv` (wird normalerweise durch `build_windows.bat` angelegt)
- Die regulären TAVIQ-Abhängigkeiten aus `requirements.txt` sind in dieser Umgebung installiert

## Tests starten

### Empfohlen: Windows

Im TAVIQ-Hauptverzeichnis `run_tests.bat` doppelklicken.

Das Skript:
1. verwendet `.build-venv\Scripts\python.exe`,
2. installiert `pytest` bei Bedarf in genau dieser Umgebung,
3. startet anschließend die Tests.

### Manuell über PowerShell

Falls `pytest` noch nicht installiert ist:

```powershell
.build-venv\Scripts\python.exe -m pip install -r requirements-dev.txt
```

Tests starten:

```powershell
.build-venv\Scripts\python.exe -m pytest
```

### macOS

`build_macos.command` legt die Umgebung `.build-venv-macos` an. Danach im
TAVIQ-Hauptverzeichnis:

```bash
.build-venv-macos/bin/python -m pip install -r requirements-dev.txt
.build-venv-macos/bin/python -m pytest
```

### Gezielt testen

```bash
python -m pytest tests/test_api_validation.py   # nur eine Datei
python -m pytest -k pager                       # nur passende Testnamen
python -m pytest --lf                           # nur zuletzt fehlgeschlagene Tests
```

### GitHub

`.github/workflows/tests.yml` führt die Suite bei jedem Pull Request und bei
jedem Push auf `main` aus. `build.yml` prüft vor einem Release zusätzlich.

## Was wird geprüft?

### Unit-Tests

- Zusammenführen verschachtelter Simulationszustände
- Unveränderte Eingabedaten und defensive Kopien
- Ausgabe öffentlicher Sitzungsinformationen ohne Sitzungstoken
- Socket-Raumnamen und Pagerstatus
- Verhalten der Sitzungsbereinigung

### Integrationstests – Flask/API

- Rendern der zentralen Seiten
- Erstellen, Auflisten und Validieren von Sitzungen
- Rollenbeitritt und Schutz vor doppelter Reservierung
- Monitorstatus, Heartbeat und manuelle Freigabe
- Verlassen und Löschen von Sitzungen
- Zugriff auf die Auswertungsseite
- Tokenprüfung und beidseitige Abschlussbestätigung

### Integrationstests – Socket.IO

- Authentifizierung von Dozent und Monitor
- Übertragung und Zusammenführung von Monitorzuständen
- Wiederherstellung des initialen Zustands
- Aufzeichnung und Bereinigung von Vitalwerten
- Helferaktionen und freie Dozentendokumentation
- Pager-Ablauf
- Pacer-Grenzwerte und Capture-Dokumentation
- Validierung und Speicherung von EKG-Aufzeichnungen
- Vollständiger Ablauf vom Simulationsende bis zum Sitzungsabschluss

### Prüfung von Eingaben und Berechtigungen

- `test_api_validation.py`: Grenzwerte und Fehlerfälle von Fallvorlagen, Sitzungen und Serverinformationen
- `test_socketio_authorization.py`: Rollen- und Tokenprüfung aller geschützten Socket.IO-Ereignisse, Trennung der Sitzungen

### Desktop-Start

- Portauswahl, Konfigurationsdatei, Protokollierung und Beenden des Serverprozesses

### Oberfläche ohne Browser

- Syntax aller JavaScript-Dateien und Laufzeittest der Sprachverwaltung
- Vorhandene Dateien, eindeutige IDs, Beschriftungen und zugelassene externe Server

## Hinweise

- Die JavaScript-Tests nutzen Node.js, unter macOS ersatzweise das mitgelieferte `jsc`. Fehlt beides, werden sie lokal übersprungen, in der CI schlagen sie fehl.
- Fallvorlagen liegen während der Tests in einem temporären Ordner, der Projektordner `Blueprints` bleibt unberührt.

- Die Tests verwenden eine isolierte In-Memory-Sitzungsverwaltung. Es werden keine echten Trainingssitzungen angelegt.
- Socket.IO-Verbindungen werden durch Testclients simuliert; es werden keine Netzwerkgeräte benötigt.
- Die Tests verändern keine Produktivdaten und starten keinen dauerhaft laufenden Server.
- Echte Browser-, Tablet- und Desktopfenster-Tests sind davon getrennt.
- Die Build-Umgebung bleibt erhalten. Es wird weder `.venv` erstellt noch eine andere Python-Umgebung angelegt.
