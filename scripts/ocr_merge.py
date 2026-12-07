#!/usr/bin/env python3
"""Dritter OCR-Durchgang für Seiten mit Blättern in verschiedenen Ausrichtungen
(z. B. quer eingeklebte Ausschnitte, kopfstehend wiederverwendetes Papier).

Jede schwache Seite wird in 0/90/180/270 Grad gelesen. Die Koordinaten aller
Lesungen werden auf das unveränderte Bild zurückgerechnet; je Bildbereich wird
der Textblock mit den meisten sicher erkannten Zeichen behalten. Das Seitenbild
bleibt in Originalausrichtung."""
import json, os, subprocess, sys, tempfile
from multiprocessing import Pool
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ocr_all import ocr, score, run, OCR_LONG, WEB_LONG, THUMB_LONG  # noqa: E402

SRC = Path(sys.argv[1]); OUT = Path(sys.argv[2]); DOCS = json.loads(Path(sys.argv[3]).read_text())
THRESH = float(sys.argv[4]) if len(sys.argv) > 4 else 70
FILES = {d["slug"]: d["file"] for d in DOCS}
os.environ["OMP_THREAD_LIMIT"] = "1"


def good(w):
    return w["c"] >= 75 and any(ch.isalpha() for ch in w["t"])


def back(x, y, rot, W, H):
    """Punkt im um rot Grad (im Uhrzeigersinn) gedrehten Bild -> Originalbild W x H."""
    if rot == 0:
        return x, y
    if rot == 90:
        return y, H - x
    if rot == 180:
        return W - x, H - y
    if rot == 270:
        return W - y, x
    raise ValueError(rot)


def blocks_from(words, rot, W, H):
    blocks = {}
    for w in words:
        a = back(w["x"], w["y"], rot, W, H)
        b = back(w["x"] + w["w"], w["y"] + w["h"], rot, W, H)
        x0, x1 = sorted((a[0], b[0])); y0, y1 = sorted((a[1], b[1]))
        nw = {**w, "x": int(x0), "y": int(y0), "w": int(x1 - x0), "h": int(y1 - y0)}
        blocks.setdefault((w["b"], w["p"]), []).append(nw)
    out = []
    for key, ws in blocks.items():
        x0 = min(w["x"] for w in ws); y0 = min(w["y"] for w in ws)
        x1 = max(w["x"] + w["w"] for w in ws); y1 = max(w["y"] + w["h"] for w in ws)
        out.append({"rot": rot, "words": ws, "box": (x0, y0, x1, y1),
                    "score": sum(len(w["t"]) for w in ws if good(w)),
                    "mean": sum(w["c"] for w in ws) / len(ws)})
    return out


def overlap(a, b):
    ix = max(0, min(a[2], b[2]) - max(a[0], b[0])); iy = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    if not inter:
        return 0.0
    area = lambda r: max(1, (r[2] - r[0]) * (r[3] - r[1]))
    return inter / min(area(a), area(b))


def process(path):
    d = json.loads(Path(path).read_text())
    if d.get("merge_checked"):
        return path, "skip"
    slug, page = d["slug"], d["page"]
    pdf = SRC / FILES[slug]
    with tempfile.TemporaryDirectory() as tmp:
        base = os.path.join(tmp, "pg")
        run(["pdftoppm", "-gray", "-png", "-singlefile", "-f", str(page), "-l", str(page),
             "-scale-to", str(OCR_LONG), str(pdf), base])
        from PIL import Image
        with Image.open(base + ".png") as im:
            W, H = im.size
        v0 = ocr(base + ".png", tmp, "o0", ["-c", "thresholding_method=0"])
        v2 = ocr(base + ".png", tmp, "o2", ["-c", "thresholding_method=2"])
        orig, orig_method = (v2, "sauvola") if score(v2) >= score(v0) else (v0, "otsu")
        cands = blocks_from(orig, 0, W, H)
        for rot in (90, 180, 270):
            img = os.path.join(tmp, f"r{rot}.png")
            run(["convert", base + ".png", "-rotate", str(rot), img])
            cands += blocks_from(ocr(img, tmp, f"r{rot}", ["-c", "thresholding_method=2"]), rot, W, H)
        strong = sorted([c for c in cands if c["score"] >= 15 and c["mean"] >= 55], key=lambda c: -c["score"])
        chosen = []
        for c in strong:
            if all(overlap(c["box"], k["box"]) < 0.3 for k in chosen):
                chosen.append(c)
        for c in cands:  # restliche Blöcke der Originalausrichtung, sofern nicht widerlegt
            if c["rot"] == 0 and c not in chosen and all(
                    k["rot"] == 0 or overlap(c["box"], k["box"]) < 0.3 for k in chosen):
                chosen.append(c)
        merged_score = sum(c["score"] for c in chosen)
        rots = sorted({c["rot"] for c in chosen if c["score"] >= 15})
        msg = f"unchanged ({score(orig)} vs {merged_score})"
        if any(r != 0 for r in rots) and merged_score > max(score(orig) * 1.1 + 30, score(d["words"]) * 1.05):
            land = W > H
            def key(c):
                cx = (c["box"][0] + c["box"][2]) / 2
                return ((1 if land and cx > W / 2 else 0), c["box"][1], c["box"][0])
            chosen.sort(key=key)
            words = []
            for bi, c in enumerate(chosen, 1):
                lines = {}
                for w in c["words"]:
                    lines.setdefault((w["b"], w["p"], w["l"]), len(lines) + 1)
                for w in c["words"]:
                    words.append({**w, "b": bi, "p": 1, "l": lines[(w["b"], w["p"], w["l"])], "o": c["rot"]})
            # Bild wieder in Originalausrichtung, falls vorher gedreht
            if d.get("rotated"):
                web = OUT / "faksimile" / slug
                run(["pdftoppm", "-jpeg", "-jpegopt", "quality=72", "-singlefile", "-f", str(page), "-l", str(page),
                     "-scale-to", str(WEB_LONG), str(pdf), os.path.join(tmp, "web")])
                run(["convert", os.path.join(tmp, "web.jpg"), "-strip", "-interlace", "Plane", "-quality", "72",
                     str(web / f"p{page:03d}.jpg")])
                run(["convert", str(web / f"p{page:03d}.jpg"), "-resize", f"{THUMB_LONG}x{THUMB_LONG}",
                     "-quality", "70", str(web / f"p{page:03d}_thumb.jpg")])
                with Image.open(web / f"p{page:03d}.jpg") as im:
                    d["web_width"], d["web_height"] = im.size
            d.update({"width": W, "height": H, "words": words, "rotated": 0, "method": orig_method,
                      "orientations": rots})
            msg = f"merged {rots}: {score(orig)} -> {merged_score}"
    d["merge_checked"] = True
    Path(path).write_text(json.dumps(d, ensure_ascii=False))
    return path, msg


def main():
    todo = []
    for p in sorted((OUT / "pages").glob("*/*.json")):
        d = json.loads(p.read_text())
        m = sum(w["c"] for w in d["words"]) / len(d["words"]) if d["words"] else 0
        if not d.get("merge_checked") and (m < THRESH or d.get("rotated")) and len(d["words"]) >= 8:
            todo.append(str(p))
    print("pages to check", len(todo), flush=True)
    with Pool(2) as pool:
        for i, (path, msg) in enumerate(pool.imap_unordered(process, todo), 1):
            print(f"{i}/{len(todo)} {Path(path).parent.name}/{Path(path).name} {msg}", flush=True)


if __name__ == "__main__":
    main()
