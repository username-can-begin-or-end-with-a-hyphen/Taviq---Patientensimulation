# Arbeitshinweise für KI-Assistenten und neue Mitwirkende

Kurze Karte des Projekts, damit nicht ganze Dateien gelesen werden müssen.
Regeln für Beiträge: [CONTRIBUTING.md](CONTRIBUTING.md), Sicherheitsmeldungen:
[SECURITY.md](SECURITY.md).

## Wo liegt was?

| Thema | Datei |
|---|---|
| Server: Routen, Sitzungen, Socket.IO-Ereignisse, Fallvorlagen | `flask-server/main.py` |
| Desktop-Fenster, Portwahl, Protokolle | `desktop_launcher.py` |
| Startseite, Sitzungsliste, Vorlagenauswahl | `templates/index.html`, `js/index.js`, `css/index.css` |
| Dozentensteuerung | `templates/steuern.html`, `js/steuern.js`, `css/steuern.css` |
| Monitorlogik für **LB15 und K3** (Pager, Alarme, AED, Pacer, NIBP, EKG-Druck) | `js/lb15.js` |
| Nur K3: Softkeys, NIBP-Ansicht | `templates/k3.html`, `js/k3.js`, `css/k3.css` (lädt zusätzlich `lb15.css`) |
| Kurvenberechnung und Zeichnung | `js/ecg.js` |
| Töne und Sprachansagen | `js/audio.js` |
| Rollentoken, Heartbeat, Verlassen | `js/session.js` |
| Auswertung | `templates/auswertung.html`, `js/auswertung.js` |
| Gemeinsames Design inklusive Dunkelmodus (nicht auf Monitor und Auswertung) | `css/taviq-design.css` |
| Bootstrap, Lucide, Socket.IO (lokal, erzeugt) | `static/vendor/`, nur über `tools/update_vendor.py` ändern |
| Übersetzungen | `static/locales/`, Regeln in `docs/LOCALIZATION.md` |

`templates/`, `js/` und `css/` liegen unter `flask-server/` beziehungsweise
`flask-server/static/`.

## Gezielt lesen

- `lb15.js`, `steuern.js`, `ecg.js` und `main.py` haben jeweils mehrere tausend
  Zeilen. Zuerst suchen, dann nur den passenden Abschnitt öffnen:
  - Serverschnittstellen: `grep -nE "^@(app.route|socketio.on)" flask-server/main.py`
  - Funktionen: `grep -n "function " flask-server/static/js/lb15.js`
  - Gegenstelle eines Ereignisses: `grep -rn "pacer_control" flask-server --include=*.js --include=*.py`
- Nicht vollständig lesen: `static/locales/*.json`, `static/locales/.lock.json`,
  `static/data/third_party_licenses.json` (zusammen über 800 KB).

## Grundregeln

- Es gibt keinen Frontend-Build. JavaScript läuft unverändert im Browser.
- Sitzungen liegen nur im Arbeitsspeicher (`sessions`). Zugriffe erfolgen unter
  `sessions_lock`; dieser Lock ist nicht wiedereintrittsfähig.
- Jedes Socket.IO-Ereignis prüft Rolle und Token auf dem Server.
- Nutzereingaben im Browser nur mit `textContent` oder `escapeHTML` ausgeben.
- Sichtbare Texte brauchen einen Schlüssel in `de.json` und `en.json`, danach
  `python tools/update_locale_lock.py` ausführen.
- Nichts von fremden Servern laden. Nach neuen Lucide-Symbolen oder
  Bootstrap-Klassen `python tools/update_vendor.py` ausführen.
- Änderungen an `lb15.js` und `lb15.css` immer an LB15 **und** K3 prüfen.

## Prüfen

```text
python -m pytest
```

Für den Ablauf im Browser `python flask-server/main.py` starten und eine Sitzung
in zwei Tabs öffnen, einmal als Dozent und einmal als Monitor.
