# Diebstahlsanzeigen

Rundschreiben des Museen-Verbands bzw. des Internationalen Verbands von Museumsbeamten über gestohlene
Kunstwerke aus 15 Archivbeständen: Faksimiles, maschinell gelesene Volltexte (TEI-XML) und eine
Jekyll-Website mit Seitenansicht und Volltextsuche – auf Deutsch (`/`) und Englisch (`/en/`).

**Status:** Arbeitsfassung. Die Texte stammen aus der Texterkennung (Tesseract) und sind nicht korrigiert.

## Inhalt

| Ordner / Datei | Inhalt |
|---|---|
| `xml/` | TEI-P5-Datei je Bestand und `diebstahlsanzeigen-korpus.xml` (alle Bestände als `teiCorpus`) |
| `faksimile/` | Seitenbilder (JPEG, 1.600 px) und Vorschaubilder je Bestand |
| `_dokumente/`, `_dokumente_en/` | eine Seite je Bestand, deutsch bzw. englisch (nur Metadaten; der Text wird aus dem XML geladen) |
| `_data/korpus.json` | Kennzahlen für die Startseite |
| `_data/i18n.yml` | Oberflächentexte auf Deutsch und Englisch |
| `_layouts/` | Seitenvorlagen (Startseite, Bestandsansicht, Suche) für beide Sprachen |
| `index.html`, `suche.html`, `methode.html`, `en/` | die Seiten selbst; `en/` enthält die englischen Fassungen |
| `assets/` | Stylesheet, JavaScript, Schriften (Anton und Cardo, SIL Open Font License) |
| `scripts/` | Skripte, mit denen OCR und XML erzeugt wurden, plus Metadaten und OCR-Rohdaten |
| `.github/workflows/pages.yml` | baut und veröffentlicht die Site auf GitHub Pages |
| `.github/workflows/issues-zuweisen.yml` | weist neue Issues dem Nutzer „wuebbena“ zu |

## Auf GitHub Pages veröffentlichen

1. Auf GitHub ein neues Repository anlegen, z. B. `diebstahlsanzeigen`.
2. Den Inhalt dieses Ordners hochladen, z. B.:
   ```bash
   git init -b main
   git add .
   git commit -m "Diebstahlsanzeigen: Daten und Website"
   git remote add origin https://github.com/<nutzer>/diebstahlsanzeigen.git
   git push -u origin main
   ```
3. Im Repository unter **Settings → Pages → Build and deployment → Source** „**GitHub Actions**“ wählen.
4. Der Workflow startet bei jedem Push auf `main` (oder manuell unter *Actions → Website veröffentlichen →
   Run workflow*). Nach ein bis zwei Minuten ist die Site unter `https://<nutzer>.github.io/diebstahlsanzeigen/`
   erreichbar.

Der Workflow setzt den Pfad (`baseurl`) automatisch passend zum Repository-Namen. Wer ohne Actions
veröffentlicht (*Source: Deploy from a branch*), trägt in `_config.yml` `baseurl: "/<repository>"` ein.

**Bildrechte:** Eine GitHub-Pages-Site ist öffentlich. Vor dem Veröffentlichen klären, ob die Faksimiles der
Archive gezeigt werden dürfen. Ohne Bilder: in `_config.yml` `show_facsimile: false` setzen und den Ordner
`faksimile/` löschen – Suche und Transkription funktionieren weiter.

## Lokal ansehen

```bash
bundle install
bundle exec jekyll serve
```
Dann `http://localhost:4000` öffnen. (Ruby 3.3 oder neuer und Bundler werden gebraucht.)

`Gemfile.lock` legt die Versionen fest, mit denen auch GitHub baut. Aktualisieren: `bundle update`, lokal prüfen,
die geänderte Datei mit committen.

## Sprachen

Die Oberfläche gibt es auf Deutsch und Englisch; der Umschalter oben rechts behält Seite, Suchbegriff und
Filter bei. Die Transkriptionen sind deutsch und werden nicht übersetzt.

- Kurze Oberflächentexte (Navigation, Knöpfe, Spaltenköpfe) stehen in `_data/i18n.yml`.
- Längere Sätze stehen in den Vorlagen in `_layouts/` jeweils als `{% if page.lang == "en" %} … {% else %} … {% endif %}`.
- Meldungen aus JavaScript (Suche, Seitenansicht) stehen am Anfang von `assets/js/tei.js`.
- Die Methodenseite gibt es zweimal: `methode.html` und `en/method.html`.
- Ort, Archiv und Bestand auf Englisch stehen in `scripts/metadaten.json` unter `"en"`.

## Texte korrigieren

Seitenansicht und Suche lesen die Dateien in `xml/` direkt im Browser. Korrekturen also einfach im XML
vornehmen, committen und pushen. Ein korrigiertes Wort kann sein `<unclear>` verlieren. Die Zeilen (`<lb/>`)
nicht löschen, sonst geht die Verknüpfung zum Bildausschnitt verloren.

**Datumsangaben** gehören in `scripts/datumskorrekturen.json`, damit sie beim nächsten Erzeugen erhalten bleiben.
Je Eintrag stehen dort die Seite, die gelesenen Wörter genau wie im XML (`text`) und entweder das richtige Datum
(`when`) oder der Grund, warum das Datum nicht zum Rundschreiben gehört (`nebendatum`). Danach Schritt 4 unten
wiederholen. Passt ein Eintrag nicht genau einmal, bricht das Skript mit einer Meldung ab.

## Daten neu erzeugen

> Achtung: `build_tei.py` überschreibt `xml/`, `_dokumente/`, `_dokumente_en/` und `_data/korpus.json`.
> Von Hand korrigierte XML-Dateien vorher sichern.

Benötigt: Tesseract 5 mit Sprachmodell `deu`, poppler-utils (`pdftoppm`, `pdfinfo`), ImageMagick,
Python 3 mit `lxml` und `Pillow`.

```bash
# 1. OCR aller Seiten (Ergebnis: <arbeitsordner>/pages/…json und /faksimile/…jpg)
python3 scripts/ocr_all.py <pdf-ordner> <arbeitsordner> scripts/dokumente.json
# 2. Schwache Seiten ganz gedreht neu lesen (90/180/270 Grad)
python3 scripts/ocr_rotfix.py <pdf-ordner> <arbeitsordner> scripts/dokumente.json
# 3. Schwache Seiten in allen vier Ausrichtungen lesen und je Bildbereich die beste Lesung behalten
python3 scripts/ocr_merge.py <pdf-ordner> <arbeitsordner> scripts/dokumente.json
# 4. TEI-XML und Site-Daten erzeugen
python3 scripts/build_tei.py <arbeitsordner> scripts/metadaten.json .
```

`scripts/metadaten.json` enthält Ort, Archiv und Bestand je PDF – dort lassen sich Angaben ergänzen,
z. B. eine `"signatur"`. `scripts/ocr-rohdaten.zip` enthält die OCR-Ergebnisse auf Wortebene (Text,
Position, Konfidenz) als JSON; entpackt als `<arbeitsordner>/pages/` kann Schritt 4 ohne neue OCR
wiederholt werden. Fehlen dort die Bilder (`<arbeitsordner>/faksimile/`), bleiben die vorhandenen stehen.
