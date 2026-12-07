#!/usr/bin/env python3
"""OCR aller Seiten: rendert jede PDF-Seite, führt Tesseract mit zwei
Binarisierungen aus, wählt die bessere Variante und speichert Zeilen/Wörter
mit Koordinaten und Konfidenzen als JSON. Erzeugt außerdem Web-Bilder."""
import csv, json, os, subprocess, sys, tempfile
from multiprocessing import Pool
from pathlib import Path

SRC = Path(sys.argv[1])          # Ordner mit PDFs
OUT = Path(sys.argv[2])          # Arbeitsordner für Ergebnisse
DOCS = json.loads(Path(sys.argv[3]).read_text())  # [{slug, file}]
OCR_LONG = 3400
WEB_LONG = 1600
THUMB_LONG = 260
os.environ["OMP_THREAD_LIMIT"] = "1"


def run(cmd):
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def tsv_words(tsv_path):
    words = []
    with open(tsv_path, newline="", encoding="utf-8") as fh:
        for r in csv.DictReader(fh, delimiter="\t", quoting=csv.QUOTE_NONE):
            if r["level"] != "5":
                continue
            t = (r["text"] or "").strip()
            if not t:
                continue
            words.append({
                "b": int(r["block_num"]), "p": int(r["par_num"]), "l": int(r["line_num"]),
                "x": int(r["left"]), "y": int(r["top"]), "w": int(r["width"]), "h": int(r["height"]),
                "c": round(float(r["conf"]), 1), "t": t,
            })
    return words


def score(words):
    return sum(len(w["t"]) for w in words if w["c"] >= 75 and any(ch.isalpha() for ch in w["t"]))


def ocr(img, tmp, tag, extra=()):
    base = os.path.join(tmp, tag)
    run(["tesseract", img, base, "-l", "deu", "--psm", "3", *extra, "tsv"])
    return tsv_words(base + ".tsv")


def osd_rotation(img):
    try:
        out = subprocess.run(["tesseract", img, "-", "--psm", "0"], capture_output=True, text=True, timeout=60).stdout
        for line in out.splitlines():
            if line.startswith("Rotate:"):
                return int(line.split(":")[1])
    except Exception:
        pass
    return 0


def process(job):
    slug, pdf, page = job
    dst = OUT / "pages" / slug
    res_path = dst / f"p{page:03d}.json"
    if res_path.exists():
        return slug, page, "skip"
    dst.mkdir(parents=True, exist_ok=True)
    web = OUT / "faksimile" / slug
    web.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        base = os.path.join(tmp, "pg")
        run(["pdftoppm", "-gray", "-png", "-singlefile", "-f", str(page), "-l", str(page),
             "-scale-to", str(OCR_LONG), str(pdf), base])
        img = base + ".png"
        rotated = 0
        v0 = ocr(img, tmp, "t0", ["-c", "thresholding_method=0"])
        v2 = ocr(img, tmp, "t2", ["-c", "thresholding_method=2"])
        best, method = (v2, "sauvola") if score(v2) >= score(v0) else (v0, "otsu")
        mean = sum(w["c"] for w in best) / len(best) if best else 0
        if mean < 55 or len(best) < 15:
            rot = osd_rotation(img)
            if rot in (90, 180, 270):
                run(["convert", img, "-rotate", str(rot), img])
                r2 = ocr(img, tmp, "r2", ["-c", "thresholding_method=2"])
                if score(r2) > score(best):
                    best, method, rotated = r2, "sauvola", rot
        from PIL import Image
        with Image.open(img) as im:
            W, H = im.size
        # Web-Bild und Vorschaubild (farbig) – ggf. gleich gedreht
        run(["pdftoppm", "-jpeg", "-jpegopt", "quality=72", "-singlefile", "-f", str(page), "-l", str(page),
             "-scale-to", str(WEB_LONG), str(pdf), os.path.join(tmp, "web")])
        webimg = os.path.join(tmp, "web.jpg")
        cmd = ["convert", webimg]
        if rotated:
            cmd += ["-rotate", str(rotated)]
        cmd += ["-strip", "-interlace", "Plane", "-quality", "72", str(web / f"p{page:03d}.jpg")]
        run(cmd)
        run(["convert", str(web / f"p{page:03d}.jpg"), "-resize", f"{THUMB_LONG}x{THUMB_LONG}", "-quality", "70",
             str(web / f"p{page:03d}_thumb.jpg")])
        with Image.open(web / f"p{page:03d}.jpg") as im:
            WW, WH = im.size
    res = {"slug": slug, "page": page, "width": W, "height": H, "web_width": WW, "web_height": WH,
           "method": method, "rotated": rotated, "words": best}
    res_path.write_text(json.dumps(res, ensure_ascii=False))
    return slug, page, f"{method} {len(best)}w"


def main():
    jobs = []
    for d in DOCS:
        pdf = SRC / d["file"]
        n = int([l for l in subprocess.run(["pdfinfo", str(pdf)], capture_output=True, text=True).stdout.splitlines()
                 if l.startswith("Pages:")][0].split()[1])
        jobs += [(d["slug"], pdf, p) for p in range(1, n + 1)]
    print("jobs", len(jobs), flush=True)
    done = 0
    with Pool(2) as pool:
        for slug, page, info in pool.imap_unordered(process, jobs):
            done += 1
            print(f"{done}/{len(jobs)} {slug} p{page} {info}", flush=True)


if __name__ == "__main__":
    main()
