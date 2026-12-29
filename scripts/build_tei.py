#!/usr/bin/env python3
"""Erzeugt aus den OCR-Ergebnissen (JSON je Seite) TEI-P5-Dateien je Bestand,
eine teiCorpus-Datei sowie die Daten, die die Jekyll-Site braucht.

Aufruf:
  python3 build_tei.py <ocr-ordner> <metadaten.json> <site-ordner>

<ocr-ordner>   enthält pages/<slug>/pNNN.json und faksimile/<slug>/pNNN.jpg
<metadaten.json> Liste der Bestände mit slug, ort, archiv, bestand, datei …
               (datumskorrekturen.json wird im selben Ordner gesucht)
<site-ordner>  Wurzel der Jekyll-Site (xml/, faksimile/, _dokumente/, _data/)
"""
import datetime
import json
import math
import re
import shutil
import sys
from pathlib import Path

from lxml import etree

TEI_NS = "http://www.tei-c.org/ns/1.0"
XML_NS = "http://www.w3.org/XML/1998/namespace"
NSMAP = {None: TEI_NS}
UNCLEAR_BELOW = 50          # Wortkonfidenz (0–100), unter der ein Wort als <unclear> markiert wird
YEAR_MIN, YEAR_MAX = 1870, 1960
TESSERACT = "Tesseract 5.3.4"
TODAY = datetime.date.today().isoformat()

MONTHS = {
    "januar": 1, "jan": 1, "jänner": 1, "februar": 2, "febr": 2, "feb": 2, "märz": 3, "maerz": 3,
    "marz": 3, "april": 4, "apr": 4, "mai": 5, "juni": 6, "jun": 6, "juli": 7, "jul": 7,
    "august": 8, "aug": 8, "september": 9, "sept": 9, "sep": 9, "oktober": 10, "okt": 10,
    "october": 10, "oct": 10, "november": 11, "nov": 11, "dezember": 12, "dez": 12, "december": 12, "dec": 12,
}
RE_FULL = re.compile(r"(?<!\d)(\d{1,2})\s?\.\s*([A-Za-zÄÖÜäöü]{3,9})\.?\s*,?\s*(1[89]\d\d)(?!\d)")
RE_NUM = re.compile(r"(?<!\d)(\d{1,2})\.\s?(\d{1,2})\.\s?(1[89]\d\d)(?!\d)")
RE_MONTH = re.compile(r"(?<![\wÄÖÜäöü])([A-Za-zÄÖÜäöü]{3,9})\.?\s+(1[89]\d\d)(?!\d)")


def T(tag):
    return f"{{{TEI_NS}}}{tag}"


def sub(parent, tag, text=None, **attrs):
    el = etree.SubElement(parent, T(tag))
    for k, v in attrs.items():
        if k == "xml_id":
            el.set(f"{{{XML_NS}}}id", v)
        else:
            el.set(k.rstrip("_"), str(v))
    if text is not None:
        el.text = text
    return el


def add_text(el, text):
    """Hängt Text an ein Element in gemischtem Inhalt an."""
    if len(el):
        last = el[-1]
        last.tail = (last.tail or "") + text
    else:
        el.text = (el.text or "") + text


def find_dates(line):
    """Sucht Datumsangaben in einer Zeile. Gibt Liste (start_char, end_char, when) zurück."""
    found = []
    for m in RE_FULL.finditer(line):
        d, mon, y = int(m.group(1)), MONTHS.get(m.group(2).lower()), int(m.group(3))
        if mon and 1 <= d <= 31 and YEAR_MIN <= y <= YEAR_MAX:
            found.append((m.start(), m.end(), f"{y:04d}-{mon:02d}-{d:02d}"))
    for m in RE_NUM.finditer(line):
        d, mon, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1 <= d <= 31 and 1 <= mon <= 12 and YEAR_MIN <= y <= YEAR_MAX:
            found.append((m.start(), m.end(), f"{y:04d}-{mon:02d}-{d:02d}"))
    for m in RE_MONTH.finditer(line):
        mon, y = MONTHS.get(m.group(1).lower()), int(m.group(2))
        if mon and YEAR_MIN <= y <= YEAR_MAX:
            found.append((m.start(), m.end(), f"{y:04d}-{mon:02d}"))
    # Überlappungen entfernen: längere/genauere Treffer zuerst
    found.sort(key=lambda f: (f[0], -(f[1] - f[0])))
    result, last_end = [], -1
    for f in found:
        if f[0] >= last_end:
            result.append(f)
            last_end = f[1]
    return result


def apply_corrections(toks, spans, corrections):
    """Berichtigt oder ergänzt Datumsangaben einer Zeile nach datumskorrekturen.json.

    spans: Liste (erstes Token, letztes Token, when). Ergebnis: (…, when, type); type ist None,
    "berichtigt" (when nach dem Faksimile gesetzt) oder "nebendatum" (gehört nicht zum Rundschreiben).
    """
    result = [(ts, te, when, None) for ts, te, when in spans]
    for c in corrections:
        ctoks = c["text"].split()
        for i in range(len(toks) - len(ctoks) + 1):
            if toks[i:i + len(ctoks)] != ctoks:
                continue
            j = i + len(ctoks) - 1
            hit = [s for s in result if s[0] <= j and s[1] >= i]
            when = c.get("when") or (hit[0][2] if hit else None)
            if when is None:
                raise SystemExit(f"Datumskorrektur ohne Datum: {c}")
            result = [s for s in result if s not in hit]
            result.append((i, j, when, "nebendatum" if "nebendatum" in c else "berichtigt"))
            c["treffer"] = c.get("treffer", 0) + 1
    return sorted(result)


def clean_words(words):
    out = []
    for w in words:
        t = w["t"].replace("­", "")
        if not t:
            continue
        if not any(ch.isalnum() for ch in t) and w["c"] < 50:
            continue  # Rauschen: reine Satzzeichen/Striche mit geringer Konfidenz
        out.append({**w, "t": t})
    return out


def group_lines(words):
    """Gruppiert Wörter nach Block/Absatz/Zeile in Tesseract-Lesereihenfolge."""
    blocks, index = [], {}
    for w in words:
        bk, lk = (w["b"], w["p"]), (w["b"], w["p"], w["l"])
        if bk not in index:
            index[bk] = {"key": bk, "lines": [], "lidx": {}}
            blocks.append(index[bk])
        blk = index[bk]
        if lk not in blk["lidx"]:
            blk["lidx"][lk] = len(blk["lines"])
            blk["lines"].append([])
        blk["lines"][blk["lidx"][lk]].append(w)
    return blocks


def build_page(div, facs, slug, pg, stats, corrections):
    n = pg["page"]
    sid = f"{slug}_p{n:03d}"
    words = clean_words(pg["words"])
    conf = round(math.fsum(w["c"] for w in words) / len(words) / 100, 2) if words else 0
    surface = sub(facs, "surface", xml_id=sid, n=n, ulx=0, uly=0, lrx=pg["width"], lry=pg["height"])
    desc = f"OCR: {TESSERACT}, Sprachmodell deu, Binarisierung {pg['method']}"
    if pg.get("rotated"):
        desc += f", Bild um {pg['rotated']}° gedreht"
    if pg.get("orientations") and any(o != 0 for o in pg["orientations"]):
        desc += ", Textblöcke in mehreren Ausrichtungen gelesen (" + ", ".join(f"{o}°" for o in pg["orientations"]) + ")"
    sub(surface, "desc", desc)
    sub(surface, "graphic", url=f"../faksimile/{slug}/p{n:03d}.jpg", mimeType="image/jpeg",
        width=f"{pg['web_width']}px", height=f"{pg['web_height']}px")
    pb_attrs = {"n": n, "facs": f"#{sid}", "xml_id": f"{slug}_pb{n:03d}"}
    if words:
        pb_attrs["cert"] = f"{conf:.2f}"
    pb = sub(div, "pb", **pb_attrs)
    pb.tail = "\n      "
    page_dates = []
    line_no = 0
    for blk in group_lines(words):
        ab = sub(div, "ab", type="ocr", n=f"{blk['key'][0]}.{blk['key'][1]}")
        o = blk["lines"][0][0].get("o", 0)
        if o:
            ab.set("rend", f"rotate({o}deg)")
        ab.tail = "\n      "
        for line in blk["lines"]:
            line_no += 1
            zid = f"{sid}_l{line_no:03d}"
            x0 = min(w["x"] for w in line); y0 = min(w["y"] for w in line)
            x1 = max(w["x"] + w["w"] for w in line); y1 = max(w["y"] + w["h"] for w in line)
            lconf = math.fsum(w["c"] for w in line) / len(line) / 100
            sub(surface, "zone", xml_id=zid, type="line", ulx=x0, uly=y0, lrx=x1, lry=y1, cert=f"{lconf:.2f}")
            add_text(ab, "\n        ")
            sub(ab, "lb", facs=f"#{zid}")
            # Zeichenpositionen der Tokens für die Datumssuche
            toks = [w["t"] for w in line]
            starts, pos = [], 0
            for t in toks:
                starts.append(pos)
                pos += len(t) + 1
            text = " ".join(toks)
            spans = []
            for s, e, when in find_dates(text):
                ts = max(i for i, st in enumerate(starts) if st <= s)
                te = max(i for i, st in enumerate(starts) if st < e)
                spans.append((ts, te, when))
            spans = apply_corrections(toks, spans, corrections)
            page_dates += [s[2] for s in spans if s[3] != "nebendatum"]
            span_at = {s[0]: s for s in spans}
            container, close_at = ab, None
            for i, w in enumerate(line):
                if i in span_at:
                    if i > 0:
                        add_text(ab, " ")
                    container = sub(ab, "date", when=span_at[i][2])
                    if span_at[i][3]:
                        container.set("type", span_at[i][3])
                    close_at = span_at[i][1]
                elif i > 0:
                    add_text(container, " ")
                if w["c"] < UNCLEAR_BELOW:
                    sub(container, "unclear", w["t"], cert=f"{w['c'] / 100:.2f}")
                    stats["unclear"] += 1
                else:
                    add_text(container, w["t"])
                if close_at is not None and i == close_at:
                    container, close_at = ab, None
            stats["words"] += len(line)
        add_text(ab, "\n      ")
    stats["conf_sum"] += math.fsum(w["c"] for w in words)
    stats["lines"] += line_no
    return {"n": n, "dates": page_dates, "words": len(words), "conf": conf}


def tei_header(parent_tag, meta, pages, words):
    header = etree.Element(T("teiHeader")) if parent_tag is None else sub(parent_tag, "teiHeader")
    fd = sub(header, "fileDesc")
    ts = sub(fd, "titleStmt")
    sub(ts, "title", f"Diebstahlsanzeigen – {meta['titel']}")
    rs = sub(ts, "respStmt")
    sub(rs, "resp", "Texterkennung (OCR) und TEI-Kodierung, automatisch erzeugt")
    sub(rs, "name", f"{TESSERACT} mit Skript build_tei.py")
    ext = sub(fd, "extent")
    sub(ext, "measure", f"{pages} Seiten", unit="pages", quantity=pages)
    sub(ext, "measure", f"{words} Wörter (OCR)", unit="words", quantity=words)
    ps = sub(fd, "publicationStmt")
    sub(ps, "p", "Arbeitsfassung. Maschinell erstellte, nicht korrigierte Rohtranskription.")
    sd = sub(fd, "sourceDesc")
    ms = sub(sd, "msDesc")
    mi = sub(ms, "msIdentifier")
    sub(mi, "settlement", meta["ort"])
    sub(mi, "repository", meta["archiv"])
    if meta.get("bestand"):
        sub(mi, "collection", meta["bestand"])
    if meta.get("signatur"):
        sub(mi, "idno", meta["signatur"], type="signatur")
    sub(mi, "idno", meta["datei"], type="dateiname")
    if meta.get("hinweis"):
        pd = sub(ms, "physDesc")
        od = sub(pd, "objectDesc")
        sub(od, "p", meta["hinweis"])
    ed = sub(header, "encodingDesc")
    pdsc = sub(ed, "projectDesc")
    sub(pdsc, "p", "Diebstahlsanzeigen des Museen-Verbands bzw. des Internationalen Verbands von "
                   "Museumsbeamten aus verschiedenen Archivbeständen; Volltexte für Recherche und Auswertung.")
    edd = sub(ed, "editorialDecl")
    sub(edd, "p", f"Der Text wurde mit {TESSERACT} (Sprachmodell deu) aus Fotografien und Scans gelesen und "
                  "nicht manuell korrigiert. Jede Seite wurde mit zwei Binarisierungen (Otsu, Sauvola) gelesen; "
                  "übernommen wurde die Variante mit mehr sicher erkannten Zeichen.")
    sub(edd, "p", "Zeilen werden mit lb markiert; lb/@facs verweist auf die Zone der Zeile im Faksimile "
                  "(Koordinaten in Pixeln des OCR-Bildes, siehe surface/@lrx und @lry).")
    sub(edd, "p", f"Wörter mit einer OCR-Konfidenz unter {UNCLEAR_BELOW} % sind als unclear ausgezeichnet; "
                  "@cert gibt die Konfidenz als Wert zwischen 0 und 1 an. pb/@cert und zone/@cert enthalten "
                  "die mittlere Wortkonfidenz der Seite bzw. Zeile.")
    sub(edd, "p", "Datumsangaben wurden automatisch per Mustererkennung als date mit normalisiertem @when "
                  f"ausgezeichnet (nur Jahre {YEAR_MIN}–{YEAR_MAX}). Die Fundstellen wurden mit den Faksimiles "
                  "verglichen: Bei date/@type=\"berichtigt\" folgt @when dem Faksimile, der Text gibt weiterhin die "
                  "Lesung der OCR wieder. date/@type=\"nebendatum\" kennzeichnet Daten, die nicht zum "
                  "Rundschreiben gehören, etwa auf wiederverwendetem Papier oder als Erwähnung im Text. "
                  "Nicht erkannte Datumsangaben sind möglich.")
    sub(edd, "p", "Silbentrennungen am Zeilenende bleiben erhalten (diplomatische Wiedergabe der OCR).")
    sub(edd, "p", "Seiten mit schwachem Ergebnis wurden zusätzlich in 90, 180 und 270 Grad gelesen; je Bildbereich "
                  "wurde die Lesung mit den meisten sicher erkannten Zeichen übernommen. ab/@rend=\"rotate(…)\" "
                  "nennt die Drehung (im Uhrzeigersinn), in der ein Block gelesen wurde; die Koordinaten beziehen "
                  "sich immer auf das ungedrehte Bild.")
    ai = sub(ed, "appInfo")
    app = sub(ai, "application", ident="tesseract", version="5.3.4")
    sub(app, "label", "Tesseract OCR")
    prof = sub(header, "profileDesc")
    lu = sub(prof, "langUsage")
    sub(lu, "language", "Deutsch", ident="de")
    rev = sub(header, "revisionDesc")
    sub(rev, "change", "Automatische Texterkennung und TEI-Erzeugung", when=TODAY)
    return header


def build_doc(meta, ocr_dir, site, corrections):
    slug = meta["slug"]
    page_files = sorted((ocr_dir / "pages" / slug).glob("p*.json"))
    pages = [json.loads(p.read_text()) for p in page_files]
    tei = etree.Element(T("TEI"), nsmap=NSMAP)
    tei.set(f"{{{XML_NS}}}id", slug)
    tei.set(f"{{{XML_NS}}}lang", "de")
    stats = {"words": 0, "unclear": 0, "conf_sum": 0.0, "lines": 0}
    facs = etree.Element(T("facsimile"))
    text = etree.Element(T("text"))
    body = sub(text, "body")
    div = sub(body, "div", type="bestand")
    div.text = "\n      "
    page_info = [build_page(div, facs, slug, pg, stats, [c for c in corrections if c["seite"] == pg["page"]])
                 for pg in pages]
    for c in corrections:
        if c.get("treffer") != 1:
            raise SystemExit(f"Datumskorrektur passt {c.get('treffer', 0)}-mal statt einmal: {slug}, {c}")
    header = tei_header(None, meta, len(pages), stats["words"])
    tei.append(header)
    tei.append(facs)
    tei.append(text)
    etree.indent(header, space="  ", level=1)
    etree.indent(facs, space="  ", level=1)
    header.tail = "\n  "
    facs.tail = "\n  "
    text.text = "\n    "; body.text = "\n      "; body.tail = "\n  "; div.tail = "\n    "; text.tail = "\n"
    tei.text = "\n  "
    if len(div):
        div[-1].tail = "\n    "
    # Bilder kopieren; ohne neue Bilder im Arbeitsordner bleiben die vorhandenen stehen
    src_img = ocr_dir / "faksimile" / slug
    dst_img = site / "faksimile" / slug
    if src_img.is_dir() and src_img.resolve() != dst_img.resolve():
        if dst_img.exists():
            shutil.rmtree(dst_img)
        shutil.copytree(src_img, dst_img)
    xml_bytes = etree.tostring(tei, xml_declaration=True, encoding="UTF-8")
    (site / "xml" / f"{slug}.xml").write_bytes(xml_bytes)
    all_dates = sorted(d for p in page_info for d in p["dates"])
    years = [int(d[:4]) for d in all_dates]
    dated_pages = [p for p in page_info if p["dates"]]
    conf = stats["conf_sum"] / stats["words"] if stats["words"] else 0
    summary = {
        "slug": slug, "seiten": len(pages), "woerter": stats["words"], "zeilen": stats["lines"],
        "unklar": stats["unclear"], "konfidenz": round(conf),
        "von": min(years) if years else None, "bis": max(years) if years else None,
        "datierte_seiten": len(dated_pages),
        "seitenjahre": [int(p["dates"][0][:4]) for p in dated_pages],
    }
    return tei, summary


MONATE = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September",
          "Oktober", "November", "Dezember"]


def datum_de(iso):
    y, m, d = (int(x) for x in iso.split("-"))
    return f"{d}. {MONATE[m - 1]} {y}"


MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
             "October", "November", "December"]


def datum_en(iso):
    y, m, d = (int(x) for x in iso.split("-"))
    return f"{d} {MONTHS_EN[m - 1]} {y}"


def fmt_int(n):
    return f"{n:,}".replace(",", ".")


def write_collection_page(site, meta, s):
    """Schreibt die Bestandsseite für die deutsche und die englische Oberfläche."""
    zeitraum = ""
    if s["von"]:
        zeitraum = str(s["von"]) if s["von"] == s["bis"] else f"{s['von']}–{s['bis']}"
    slug = meta["slug"]
    fassungen = [
        ("de", "_dokumente", meta, fmt_int(s["woerter"]), f"/en/collection/{slug}/"),
        ("en", "_dokumente_en", {**meta, **meta.get("en", {})}, f"{s['woerter']:,}", f"/bestand/{slug}/"),
    ]
    for lang, ordner, m, woerter, alt in fassungen:
        fm = {
            "layout": "dokument",
            "lang": lang,
            "title": m["titel"],
            "slug": slug,
            "ort": m["ort"],
            "archiv": m["archiv"],
            "bestand": m.get("bestand", ""),
            "hinweis": m.get("hinweis", "") if lang == "de" else meta.get("en", {}).get("hinweis", ""),
            "datei": meta["datei"],
            "seiten": s["seiten"],
            "woerter": woerter,
            "konfidenz": s["konfidenz"],
            "zeitraum": zeitraum,
            "xml": f"/xml/{slug}.xml",
            "vorschau": f"/faksimile/{slug}/p{meta.get('vorschauseite', 1):03d}_thumb.jpg",
            "alt_url": alt,
        }
        lines = ["---"] + [f"{k}: {json.dumps(v, ensure_ascii=False)}" for k, v in fm.items()] + ["---", ""]
        (site / ordner).mkdir(parents=True, exist_ok=True)
        (site / ordner / f"{slug}.html").write_text("\n".join(lines), encoding="utf-8")


def main():
    ocr_dir, meta_path, site = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    metas = json.loads(meta_path.read_text(encoding="utf-8"))
    corr_path = meta_path.with_name("datumskorrekturen.json")
    corrections = json.loads(corr_path.read_text(encoding="utf-8")) if corr_path.exists() else {}
    unknown = set(corrections) - {m["slug"] for m in metas}
    if unknown:
        raise SystemExit(f"Datumskorrekturen für unbekannte Bestände: {', '.join(sorted(unknown))}")
    for d in ("xml", "faksimile", "_dokumente", "_dokumente_en", "_data"):
        (site / d).mkdir(parents=True, exist_ok=True)
    corpus = etree.Element(T("teiCorpus"), nsmap=NSMAP)
    ch = sub(corpus, "teiHeader")
    fd = sub(ch, "fileDesc")
    sub(sub(fd, "titleStmt"), "title", "Diebstahlsanzeigen – Korpus")
    sub(sub(fd, "publicationStmt"), "p", "Arbeitsfassung. Maschinell erstellte, nicht korrigierte Rohtranskription.")
    sub(sub(fd, "sourceDesc"), "p", f"{len(metas)} Archivbestände; Einzelnachweise in den teiHeadern der TEI-Dokumente.")
    summaries = []
    for meta in metas:
        tei, s = build_doc(meta, ocr_dir, site, corrections.get(meta["slug"], []))
        write_collection_page(site, meta, s)
        corpus.append(tei)
        summaries.append(s)
        print(f"{meta['slug']}: {s['seiten']} S., {s['woerter']} W., Ø {s['konfidenz']} %, {s['von']}–{s['bis']}")
    etree.indent(ch, space="  ", level=1)
    (site / "xml" / "diebstahlsanzeigen-korpus.xml").write_bytes(
        etree.tostring(corpus, xml_declaration=True, encoding="UTF-8"))
    # Korpusdaten für die Startseite
    years = [y for s in summaries for y in s["seitenjahre"]]
    hist = []
    if years:
        lo, hi = min(years), max(years)
        counts = {y: years.count(y) for y in range(lo, hi + 1)}
        mx = max(counts.values())
        for y in range(lo, hi + 1):
            rand = y in (lo, hi) and min(y % 5, 5 - y % 5) >= 3
            hist.append({"jahr": y, "n": counts[y], "pct": round(100 * counts[y] / mx, 1),
                         "beschriftung": y % 5 == 0 or rand})
    total_words = sum(s["woerter"] for s in summaries)
    korpus = {
        "bestaende": len(summaries),
        "seiten": sum(s["seiten"] for s in summaries),
        "woerter": fmt_int(total_words),
        "datierte_seiten": sum(s["datierte_seiten"] for s in summaries),
        "von": min(years) if years else None,
        "bis": max(years) if years else None,
        "konfidenz": round(sum(s["konfidenz"] * s["woerter"] for s in summaries) / total_words) if total_words else 0,
        "jahre": hist,
        "erzeugt": TODAY,
        "erzeugt_de": datum_de(TODAY),
        "erzeugt_en": datum_en(TODAY),
        "woerter_en": f"{total_words:,}",
    }
    (site / "_data" / "korpus.json").write_text(json.dumps(korpus, ensure_ascii=False, indent=1), encoding="utf-8")
    print("Korpus:", {k: v for k, v in korpus.items() if k != "jahre"})


if __name__ == "__main__":
    main()
