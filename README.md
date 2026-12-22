<p align="center">
  <img src="assets/taviq.ico" alt="TAVIQ App-Logo" width="96">
</p>

<h1 align="center">TAVIQ</h1>

<p align="center">
  <strong>Patientensimulation für Training, Teamarbeit und Nachbesprechung.</strong>
</p>

<p align="center">
  Szenarien vorbereiten, gemeinsam durchspielen und strukturiert auswerten.
</p>

<p align="center">
  <a href="#funktionen">Funktionen</a> ·
  <a href="#starten">Starten</a> ·
  <a href="#fallvorlagen-beta-14">Fallvorlagen</a> ·
  <a href="#desktop-app-bauen">Desktop-App bauen</a> ·
  <a href="#sicherheit-und-lizenzen">Sicherheit und Lizenzen</a>
</p>

---

## Ein Szenario, zwei Perspektiven

TAVIQ verbindet eine Dozentensteuerung mit einer interaktiven Monitoransicht
für Teilnehmende. Der aufgezeichnete Verlauf unterstützt anschließend die
gemeinsame Nachbesprechung.

## Funktionen

- **Szenarien steuern:** Vitalwerte, Kurven, EKG-Pathologien,
  Reanimationssituationen und Ereignisse gezielt verändern.
- **Monitor simulieren:** Vitalwerte, 6- und 12-Kanal-EKG, Alarme sowie
  Defibrillator- und Pacer-Funktionen darstellen. Für Teilnehmende stehen
  die Monitoransichten Taviq LB15 und Taviq K3 zur Auswahl.
- **Maßnahmen nachvollziehen:** Reanimations- und AED-Aktionen sowie weitere
  Ereignisse im zeitlichen Verlauf dokumentieren.
- **Simulationen auswerten:** Kurven, Maßnahmen und Ereignisse gemeinsam
  betrachten und für eine strukturierte Nachbesprechung nutzen.

### Ablauf einer Simulation

1. Auf dem Dozenten-PC eine Sitzung erstellen und das gewünschte Monitorsystem
   auswählen.
2. Dozenten- und Monitoransicht derselben Sitzung öffnen.
3. Das Szenario durchführen und den Verlauf über die Dozentensteuerung
   beeinflussen.
4. Aufzeichnung und dokumentierte Maßnahmen gemeinsam nachbesprechen.

## Fallvorlagen

Unter **Fallvorlagen verwalten** erstellst, bearbeitest und löschst du per
Formular einfache `.bp`-JSON-Vorlagen mit Szenarioangaben, Startwerten,
EKG/Rhythmus und Alarmierung. Beim Anlegen wählst du sie im Szenarioalbum nach
Titel und Beschreibung; die Daten werden übernommen.

Optionale JPG-, PNG- oder WebP-Titelbilder werden für die bessere Ansicht der Vorlage verwendet. 
Beim ersten Start legt TAVIQneben der App den Ordner `Blueprints` samt Beispielvorlage an 
und übernimmt ältere Vorlagen. Die Verwaltung ist auf dem TAVIQ-Rechner verfügbar. Mehr dazu
in der [Blueprints-Dokumentation](Blueprints/README.md).

## Starten

### Portable Windows-App (empfohlen)

1. Den bereitgestellten TAVIQ-Ordner auf den Dozenten-PC kopieren.
2. `TAVIQ.exe` per Doppelklick starten.
3. Auf der Startseite eine Sitzung erstellen.
4. Die angezeigte Netzwerkadresse auf den weiteren Geräten im selben WLAN
   oder LAN öffnen.

Der lokale Server startet automatisch. Auf dem Ziel-PC ist keine separate
Python-Installation erforderlich.

### Aus dem Quellcode starten

Voraussetzung: Windows 10 oder 11 sowie Python 3.12 mit Python Launcher
(`py`). Die Befehle im Projekt-Hauptverzeichnis ausführen:

```powershell
py -3.12 -m venv .venv
.venv\Scripts\activate
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
python desktop_launcher.py
```

Alternativ kannst du nur den Server starten:

```powershell
python flask-server\main.py
```

Danach ist TAVIQ lokal unter `http://127.0.0.1:5000/` erreichbar.

## Voraussetzungen und Netzwerk

| Nutzung | Entwicklung und Build |
|---|---|
| Windows 10/11 oder macOS | Python 3.12 auf dem Build-System |
| Windows: Microsoft Edge WebView2 Runtime; macOS: integrierte WebKit-WebView | Internetverbindung für die Ersteinrichtung |
| TCP-Port 5000 verfügbar | Windows: Python Launcher (`py`); macOS: `python3.12` |

Im laufenden Betrieb benötigt TAVIQ kein Internet, ein lokales Netz genügt.
Für weitere Geräte müssen alle Geräte im selben WLAN oder LAN sein. Auf dem
Dozenten-PC muss eingehender Netzwerkverkehr für TCP-Port **5000** im privaten
Netzwerk erlaubt sein. Die benötigte Adresse wird auf der TAVIQ-Startseite
angezeigt.

## Desktop-App bauen

TAVIQ kann als native Desktop-App für Windows und macOS gebaut werden. Baue
die App jeweils auf dem Zielbetriebssystem.

**Windows**

1. Das vollständige Projektverzeichnis auf einem Windows-PC öffnen.
2. `build_windows.bat` per Doppelklick starten.
3. Die portable Anwendung wird unter `dist\TAVIQ.exe` erstellt.

**macOS**

1. Das vollständige Projektverzeichnis auf einen Mac mit Python 3.12 kopieren.
2. `build_macos.command` per Doppelklick starten. Falls macOS die Ausführung
   blockiert, zuerst im Terminal `chmod +x build_macos.command` ausführen.
3. Die native App wird unter `dist/TAVIQ.app` erstellt.

Beide Build-Skripte verwenden getrennte virtuelle Umgebungen und erstellen die
Lizenzübersicht automatisch. Für den ersten Build wird eine Internetverbindung
benötigt. Der macOS-Build muss auf macOS laufen; für Intel und Apple Silicon
werden zunächst getrennte Builds empfohlen. Weitere Hinweise:
[Windows](docs/DESKTOP-WINDOWS-README.md) · [macOS](docs/MACOS-README.md).

## Fehlerbehebung

| Problem | Prüfen |
|---|---|
| TAVIQ startet nicht | `Logs\taviq.log` öffnen. |
| Tablet oder zweiter PC verbindet sich nicht | WLAN/LAN, IP-Adresse und Windows-Firewall prüfen. |
| Sitzung wird nicht angezeigt | Sicherstellen, dass beide Ansichten derselben Sitzung beigetreten sind. |
| Port 5000 ist belegt | Prüfen, ob eine andere Anwendung den Port verwendet. |
| Desktopfenster öffnet sich nicht | Microsoft Edge WebView2 Runtime installieren. |
| Build schlägt fehl | Internetverbindung und Python 3.12 prüfen; danach den Build erneut starten. |

Weitere technische Hinweise stehen in
[Windows-Dokumentation](docs/DESKTOP-WINDOWS-README.md) und
[macOS-Dokumentation](docs/MACOS-README.md). Für Fehlerberichte hilft
zusätzlich die Protokolldatei `Logs/taviq.log`.

## Entwicklung

TAVIQ basiert auf Python, Flask und Flask-Socket.IO. Die Benutzeroberfläche
liegt in `flask-server/templates/` und `flask-server/static/`.

Kurze Hinweise zu Issues, Tests und Pull Requests stehen in
[CONTRIBUTING.md](CONTRIBUTING.md).

```text
TAVIQ/
├── assets/                   # Anwendungssymbol
├── flask-server/
│   ├── main.py               # Backend und Sitzungsverwaltung
│   ├── templates/            # HTML-/Jinja-Seiten
│   └── static/               # CSS, JavaScript und Bilder
├── Blueprints/               # Fallvorlagen
├── Logs/                     # Laufzeitprotokolle
├── desktop_launcher.py       # Desktop- und Serverstart
├── build_windows.bat         # Windows-Build
├── build_macos.command       # macOS-Build
├── docs/                     # Plattform-, Build- und Testdokumentation
├── LICENSES.md               # Drittanbieter-Lizenzen
├── SECURITY.md               # Sicherheitsmeldungen
├── CODE_OF_CONDUCT.md        # Verhaltenskodex
├── requirements-license.txt  # Werkzeug zur Lizenzübersicht
├── TAVIQ.spec                # PyInstaller-Konfiguration
└── requirements.txt          # Python-Abhängigkeiten
```

Dokumentation und Testhinweise findest du in `docs/`, darunter
[`PORTABLE_APP_README.md`](docs/PORTABLE_APP_README.md) und
[`TESTING.md`](docs/TESTING.md). Vor einer Veröffentlichung sollten
Sitzungsablauf, Verbindung beider Rollen, Monitorsteuerung, Simulationsende
und Auswertung gemeinsam getestet werden.

## Sicherheit und Lizenzen

TAVIQ ist ausschließlich für Training und Simulation vorgesehen.

> **Kein Medizinprodukt:** Alle dargestellten Werte, Kurven und
> Gerätefunktionen sind simuliert. TAVIQ darf nicht zur Überwachung, Diagnose
> oder Behandlung realer Patientinnen und Patienten eingesetzt werden.

Für zusätzliche Transparenz: [VirusTotal-Scan der Datei ansehen](https://www.virustotal.com/gui/file/6f8bfc56480a97e5efca7017485500aa8652e6af8935d9dff83fd9045f6c31ca?nocache=1).

Die Bezeichnungen Taviq LB15 und Taviq K3 stehen für simulierte
Monitoransichten von TAVIQ.

Die Nutzungsbedingungen stehen in [`LICENSE`](LICENSE). Die Lizenzen der
verwendeten Python-Bibliotheken einschließlich transitiver Abhängigkeiten
werden bei Windows- und macOS-Builds automatisch erfasst. Sie sind in TAVIQ
unter **Open-Source-Lizenzen** und in
`flask-server/static/data/third_party_licenses.json` einsehbar. Hinweise zur
Aktualisierung stehen in [`LICENSES.md`](LICENSE). Das Erzeugungswerkzeug ist
separat in `requirements-license.txt` aufgeführt und gehört nicht zu den
Laufzeit-Abhängigkeiten.

Weitere Informationen: [`SECURITY.md`](SECURITY.md) ·
[`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).

## Monitor-Dummy

Im Rahmen der Entwicklung von Taviq wurde ein Monitorgehäuse für ein IPad-5 entwickelt und mit einem 3D Drucker hergestellt. Datein
zu freien Verwendung finden sich hier: 

<p align="center">
  <a href="https://www.thingiverse.com/thing:7453994"><strong>Thingiverse</a>
</p>

<p align="center">
  <a href="https://www.printables.com/model/1963184-dummy-for-patient-monitor-in-ems-ipad-inlet"><strong>Printables</a>
</p>

## TAVIQ unterstützen

Wenn TAVIQ bei Ausbildung, Training oder Simulation hilft und du die
Weiterentwicklung unterstützen möchtest, freue ich mich über einen Kaffee.
Vielen Dank!

<p align="center">
  <a href="https://buymeacoffee.com/docfriday"><strong>☕ Buy me a coffee</strong></a>
</p>

<p align="center">
  <sub>Für Training. Für Teamarbeit. Für eine bessere Nachbesprechung.</sub>
</p>
