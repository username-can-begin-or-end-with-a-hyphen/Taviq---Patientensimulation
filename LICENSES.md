# Drittanbieter-Lizenzen

Die Lizenzübersicht in TAVIQ wird aus der tatsächlich installierten Laufzeitumgebung
generiert. Dadurch werden auch transitive Abhängigkeiten erfasst, nicht nur die direkt
in `requirements.txt` aufgeführten Pakete.

## Browserbibliotheken

Bootstrap (Auszug), Lucide (Auszug) und Socket.IO liegen mit ihren vollständigen
Lizenztexten unter `flask-server/static/vendor/`. TAVIQ lädt im Betrieb nichts von
fremden Servern. Die Bibliotheken behalten ihre eigene Lizenz (MIT, ISC).

```powershell
python tools/update_vendor.py
```

Das Skript lädt die festgelegten Versionen, prüft ihre SHA-256-Prüfsummen und übernimmt
nur verwendete Symbole und CSS-Regeln. Es muss nach neuen Lucide-Symbolen oder
Bootstrap-Klassen erneut ausgeführt werden. `tests/test_vendor.py` meldet fehlende Symbole.

## Manuell aktualisieren

Im aktivierten Projekt-Environment aus dem Projekt-Hauptverzeichnis:

```powershell
python -m pip install -r requirements.txt
python -m pip install -r requirements-license.txt
New-Item -ItemType Directory -Force flask-server\static\data | Out-Null
pip-licenses --from=mixed --format=json --with-urls --with-license-files --with-notice-files --output-file="flask-server\static\data\third_party_licenses.json"
```

*(Hinweis zu v6-Optionen: Die früheren Singular-Flags `--with-license-file` und `--with-notice-file` wurden durch die Plural-Optionen `--with-license-files` und `--with-notice-files` ersetzt. Bei Bedarf können Dateipfade separat über `--with-license-paths` bzw. `--with-notice-paths` gesteuert werden.)*

Der Windows-Build führt diese Schritte automatisch aus. Die JSON-Datei wird von der
Webseite `/lizenzen` geladen und durch PyInstaller mit in die portable Anwendung
übernommen, da der komplette Ordner `flask-server/static` Bestandteil des Builds ist.

`pip-licenses` ist ein reines Build-/Dokumentationswerkzeug und wird nicht als
Laufzeitabhängigkeit in `requirements.txt` aufgenommen. Es ist separat in
`requirements-license.txt` aufgeführt.

Die Lizenzangaben stammen aus den Paket-Metadaten und den mit den Paketen gelieferten
Lizenz-/NOTICE-Dateien. Ein `UNKNOWN`-Eintrag bedeutet, dass die jeweilige Distribution
keine maschinenlesbare Angabe bereitstellt; solche Fälle sollten vor einer Veröffentlichung
manuell geprüft werden.
