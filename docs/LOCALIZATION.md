# Lokalisierung

Die Sprachkataloge befinden sich unter `flask-server/static/locales/`.
`en.json` ist der primäre Katalog; jeder Schlüssel muss auch in `de.json`
vorhanden sein. Verwende mindestens drei durch Punkte getrennte
`camelCase`-Segmente, zum Beispiel `home.simulation.createButton`.
Die Schlüssel beschreiben den UI-Kontext, nicht den angezeigten Text.

Füge einen Schlüssel in beide Kataloge ein, bevor du ihn verwendest. Platzhalter
müssen in allen Sprachen identisch sein. Werte, die zur Laufzeit eingesetzt
werden, werden in geschweifte Klammern gesetzt:

```js
window.TaviqI18n.t("common.content.cancel");
```

Bei Meldungen mit Laufzeitwerten muss derselbe `{platzhalterName}` in beiden
Sprachkatalogen stehen. Übergib den Wert als zweites Argument an `t`.
`flask-server/static/locales/.lock.json` speichert die Hashes der Ausgangstexte
sowie die Quellversion, auf deren Grundlage die jeweilige Übersetzung freigegeben
wurde. Aktualisiere nach Änderungen am englischen Text `sourceHashes`.
`approvedSourceHashes` darfst du nur aktualisieren, wenn die Zielübersetzung
geprüft wurde oder die Änderung ein Tippfehler ohne Bedeutungsänderung korrigiert.
Beides übernimmt `python tools/update_locale_lock.py`; mit `--approve` werden
geprüfte Übersetzungen zugleich freigegeben.
`tests/test_i18n_catalogs.py` prüft Katalogschema, Übereinstimmung der Sprachen
und Lock-Hashes; der Frontend-Syntaxcheck prüft, ob sich das JavaScript parsen lässt.

Verwende in statischem Markup `data-i18n-key` auf Elementen, die nur Text
enthalten. Für übersetzbare Attribute gibt es die passenden Schlüsselattribute
`data-i18n-title`, `data-i18n-aria-label`, `data-i18n-placeholder` und
`data-i18n-alt`. Markiere keine nutzerseitig eingegebenen Inhalte zur
Übersetzung. Bei dynamisch erzeugten Elementen verwendest du
`TaviqI18n.setText(element, key, params)`, damit der Text bei einem
Sprachwechsel aktualisiert wird.

Serverseitige Fehlerdetails bleiben für Protokolle verfügbar. Ordne stabile
Fehlercodes lokalisierten Meldungen zu, bevor du sie Nutzerinnen und Nutzern
anzeigst. Die Laufzeit übersetzt weder beliebige Quelltexte noch Browserdialoge
automatisch; übergib an `alert` und `confirm` bereits lokalisierte, anhand eines
Schlüssels erzeugte Meldungen.
