#!/usr/bin/env python3
"""Zweiter OCR-Durchgang: Seiten mit niedriger mittlerer Konfidenz werden in
den Drehungen 90/180/270 Grad erneut gelesen. Ist eine Drehung deutlich besser,
werden OCR-Ergebnis, Web-Bild und Vorschaubild ersetzt."""
import json, os, subprocess, sys, tempfile
from multiprocessing import Pool
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ocr_all import ocr, score, run, OCR_LONG, WEB_LONG, THUMB_LONG  # noqa: E402

SRC = Path(sys.argv[1]); OUT = Path(sys.argv[2]); DOCS = json.loads(Path(sys.argv[3]).read_text())
THRESH = float(sys.argv[4]) if len(sys.argv) > 4 else 70
os.environ["OMP_THREAD_LIMIT"] = "1"
FILES = {d["slug"]: d["file"] for d in DOCS}


def mean_conf(words):
    return sum(w["c"] for w in words) / len(words) if words else 0


def process(path):
    d = json.loads(Path(path).read_text())
    if d.get("rotfix_checked"):
        return path, "skip"
    slug, page = d["slug"], d["page"]
    pdf = SRC / FILES[slug]
    base_score = score(d["words"])
    with tempfile.TemporaryDirectory() as tmp:
        b = os.path.join(tmp, "pg")
        run(["pdftoppm", "-gray", "-png", "-singlefile", "-f", str(page), "-l", str(page),
             "-scale-to", str(OCR_LONG), str(pdf), b])
        best = (base_score, None, None, None)
        for rot in (180, 90, 270):
            img = os.path.join(tmp, f"r{rot}.png")
            run(["convert", b + ".png", "-rotate", str(rot), img])
            w = ocr(img, tmp, f"r{rot}", ["-c", "thresholding_method=2"])
            s = score(w)
            if s > best[0]:
                best = (s, rot, w, img)
        msg = "unchanged"
        if best[1] is not None and best[0] > max(1.3 * base_score, base_score + 40):
            rot, img = best[1], best[3]
            w0 = ocr(img, tmp, "o0", ["-c", "thresholding_method=0"])
            words, method = (best[2], "sauvola") if best[0] >= score(w0) else (w0, "otsu")
            from PIL import Image
            with Image.open(img) as im:
                W, H = im.size
            web = OUT / "faksimile" / slug
            run(["pdftoppm", "-jpeg", "-jpegopt", "quality=72", "-singlefile", "-f", str(page), "-l", str(page),
                 "-scale-to", str(WEB_LONG), str(pdf), os.path.join(tmp, "web")])
            run(["convert", os.path.join(tmp, "web.jpg"), "-rotate", str(rot), "-strip", "-interlace", "Plane",
                 "-quality", "72", str(web / f"p{page:03d}.jpg")])
            run(["convert", str(web / f"p{page:03d}.jpg"), "-resize", f"{THUMB_LONG}x{THUMB_LONG}", "-quality", "70",
                 str(web / f"p{page:03d}_thumb.jpg")])
            with Image.open(web / f"p{page:03d}.jpg") as im:
                WW, WH = im.size
            d.update({"width": W, "height": H, "web_width": WW, "web_height": WH, "method": method,
                      "rotated": rot, "words": words})
            msg = f"rotated {rot}: score {base_score} -> {score(words)}"
    d["rotfix_checked"] = True
    Path(path).write_text(json.dumps(d, ensure_ascii=False))
    return path, msg


def main():
    todo = []
    for p in sorted((OUT / "pages").glob("*/*.json")):
        d = json.loads(p.read_text())
        if not d.get("rotfix_checked") and mean_conf(d["words"]) < THRESH and len(d["words"]) >= 8:
            todo.append(str(p))
    # dichte Doppelseiten-Fotos zuletzt
    todo.sort(key=lambda t: ("berlin-zentralarchiv-2026" in t, t))
    print("pages to check", len(todo), flush=True)
    with Pool(2) as pool:
        for i, (path, msg) in enumerate(pool.imap_unordered(process, todo), 1):
            print(f"{i}/{len(todo)} {Path(path).parent.name}/{Path(path).name} {msg}", flush=True)


if __name__ == "__main__":
    main()
