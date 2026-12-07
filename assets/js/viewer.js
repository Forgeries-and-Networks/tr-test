/* Seitenbetrachter: Faksimile und Transkription eines Bestands. */
(function () {
  "use strict";
  var root = document.getElementById("viewer");
  if (!root) return;
  var $ = function (id) { return document.getElementById(id); };
  var leiste = $("leiste"), buehne = $("buehne"), blatt = $("blatt"), bild = $("blattbild"), zonenEl = $("zonen");
  var trans = $("transkription"), angaben = $("seitenangaben"), nrInput = $("seitennr"), gesamtEl = $("seitengesamt");
  var mitBild = window.SITE ? window.SITE.faksimile !== false : true;
  if (!mitBild) root.classList.add("ohne-bild");

  var params = new URLSearchParams(window.location.search);
  var suchQ = (params.get("q") || "").trim();
  var unscharf = params.get("unscharf") !== "0";
  var suchMuster = suchQ ? TEI.muster(suchQ, unscharf) : [];

  var daten = null, index = 0, aktiveZeile = null;
  var ansicht = { s: 1, x: 0, y: 0, eingepasst: true };

  function seiteAusHash() {
    var m = /seite-(\d+)/.exec(window.location.hash);
    return m ? parseInt(m[1], 10) - 1 : 0;
  }

  /* ---------- Faksimile: Zoom und Verschieben ---------- */
  function anwenden() {
    blatt.style.transform = "translate(" + ansicht.x + "px," + ansicht.y + "px) scale(" + ansicht.s + ")";
    blatt.style.setProperty("--inv", (1 / ansicht.s).toFixed(3));
    $("bildinfo").textContent = Math.round(ansicht.s * 100) + " %";
  }
  function einpassen() {
    var bw = blatt.offsetWidth || 1, bh = blatt.offsetHeight || 1;
    var w = buehne.clientWidth, h = buehne.clientHeight;
    ansicht.s = Math.min(w / bw, h / bh) * 0.97;
    ansicht.x = (w - bw * ansicht.s) / 2;
    ansicht.y = (h - bh * ansicht.s) / 2;
    ansicht.eingepasst = true;
    anwenden();
  }
  function zoomUm(faktor, cx, cy) {
    var alt = ansicht.s, neu = Math.max(0.05, Math.min(alt * faktor, 6));
    if (cx === undefined) { cx = buehne.clientWidth / 2; cy = buehne.clientHeight / 2; }
    ansicht.x = cx - (cx - ansicht.x) * (neu / alt);
    ansicht.y = cy - (cy - ansicht.y) * (neu / alt);
    ansicht.s = neu;
    ansicht.eingepasst = false;
    anwenden();
  }
  root.querySelectorAll("[data-zoom]").forEach(function (b) {
    b.addEventListener("click", function () {
      var a = b.getAttribute("data-zoom");
      if (a === "ein") zoomUm(1.25); else if (a === "aus") zoomUm(0.8); else einpassen();
    });
  });
  buehne.addEventListener("wheel", function (e) {
    e.preventDefault();
    var r = buehne.getBoundingClientRect();
    zoomUm(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  buehne.addEventListener("dblclick", function (e) {
    var r = buehne.getBoundingClientRect();
    zoomUm(1.6, e.clientX - r.left, e.clientY - r.top);
  });
  buehne.addEventListener("keydown", function (e) {
    if (e.key === "+" || e.key === "=") { zoomUm(1.25); e.preventDefault(); }
    else if (e.key === "-") { zoomUm(0.8); e.preventDefault(); }
    else if (e.key === "0") { einpassen(); e.preventDefault(); }
  });
  var zug = null;
  buehne.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    zug = { x: e.clientX, y: e.clientY, ox: ansicht.x, oy: ansicht.y, bewegt: false };
    buehne.setPointerCapture(e.pointerId);
  });
  buehne.addEventListener("pointermove", function (e) {
    if (!zug) return;
    var dx = e.clientX - zug.x, dy = e.clientY - zug.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) { zug.bewegt = true; buehne.classList.add("zieht"); }
    ansicht.x = zug.ox + dx; ansicht.y = zug.oy + dy; ansicht.eingepasst = false;
    anwenden();
  });
  function zugEnde(e) {
    if (!zug) return;
    var warKlick = !zug.bewegt;
    zug = null;
    buehne.classList.remove("zieht");
    if (warKlick && e.type === "pointerup") {
      var z = document.elementsFromPoint(e.clientX, e.clientY).filter(function (el) { return el.classList.contains("zone"); })[0];
      if (z) aktiviere(parseInt(z.getAttribute("data-z"), 10), { textScrollen: true });
    }
  }
  buehne.addEventListener("pointerup", zugEnde);
  buehne.addEventListener("pointercancel", zugEnde);
  window.addEventListener("resize", function () { if (ansicht.eingepasst) einpassen(); });

  function zoneSichtbar(zone) {
    if (!zone || ansicht.eingepasst) return;
    var sf = blatt.offsetWidth / zone.surface.breite;
    var cx = ((zone.x0 + zone.x1) / 2) * sf * ansicht.s + ansicht.x;
    var cy = ((zone.y0 + zone.y1) / 2) * sf * ansicht.s + ansicht.y;
    var w = buehne.clientWidth, h = buehne.clientHeight;
    if (cx < 40 || cx > w - 40 || cy < 40 || cy > h - 40) {
      ansicht.x += w / 2 - cx; ansicht.y += h / 2 - cy; anwenden();
    }
  }

  /* Scrollt nur innerhalb eines Containers, nicht das ganze Fenster. */
  function scrolleIn(el, box, mitte) {
    if (!el || !box) return;
    var r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    var vertikal = box.scrollHeight > box.clientHeight + 1, horizontal = box.scrollWidth > box.clientWidth + 1;
    if (vertikal) {
      if (mitte) box.scrollTop += (r.top - b.top) - (b.height - r.height) / 2;
      else if (r.top < b.top) box.scrollTop -= b.top - r.top + 8;
      else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 8;
    }
    if (horizontal) {
      if (r.left < b.left) box.scrollLeft -= b.left - r.left + 8;
      else if (r.right > b.right) box.scrollLeft += r.right - b.right + 8;
    }
    if (mitte && !vertikal && (r.top < 0 || r.bottom > window.innerHeight)) el.scrollIntoView({ block: "center" });
  }

  /* ---------- Transkription ---------- */
  function teilHTML(teil, inhalt) {
    var h = inhalt;
    if (teil.unsicher) {
      var k = teil.cert !== null && teil.cert !== undefined ? Math.round(teil.cert * 100) : null;
      h = '<span class="unsicher"' + (k !== null ? ' title="OCR-Konfidenz ' + k + ' %"' : "") + ">" + h + "</span>";
    }
    if (teil.when) h = '<time datetime="' + TEI.html(teil.when) + '" title="Erkanntes Datum: ' + TEI.datum(teil.when) + '">' + h + "</time>";
    return h;
  }
  function zeileHTML(zeile) {
    var bereiche = suchMuster.length ? TEI.treffer(zeile.text, suchMuster, unscharf) : [];
    var pos = 0, out = "";
    zeile.teile.forEach(function (teil) {
      var start = pos, ende = pos + teil.text.length, inhalt = "", c = start;
      bereiche.forEach(function (b) {
        var a = Math.max(b[0], start), e = Math.min(b[1], ende);
        if (a >= e || a < c) return;
        inhalt += TEI.html(teil.text.slice(c - start, a - start)) + "<mark>" + TEI.html(teil.text.slice(a - start, e - start)) + "</mark>";
        c = e;
      });
      inhalt += TEI.html(teil.text.slice(c - start));
      out += teilHTML(teil, inhalt);
      pos = ende;
    });
    return { html: out, treffer: bereiche.length };
  }

  function zeigeSeite(i, opts) {
    opts = opts || {};
    if (!daten) return;
    index = Math.max(0, Math.min(i, daten.seiten.length - 1));
    var s = daten.seiten[index];
    aktiveZeile = null;
    nrInput.value = s.index + 1;
    $("zurueck").disabled = index === 0;
    $("vor").disabled = index === daten.seiten.length - 1;
    leiste.querySelectorAll("button").forEach(function (b, bi) {
      if (bi === index) { b.setAttribute("aria-current", "page"); scrolleIn(b, leiste.parentNode, false); }
      else b.removeAttribute("aria-current");
    });
    if (opts.hash !== false) history.replaceState(null, "", "#seite-" + (index + 1));

    // Bild
    if (mitBild && s.surface && s.surface.bild) {
      bild.alt = "Faksimile der Seite " + (index + 1);
      bild.onload = function () {
        blatt.style.width = bild.naturalWidth + "px";
        blatt.style.height = bild.naturalHeight + "px";
        einpassen();
        root.classList.remove("bild-laedt");
      };
      bild.onerror = function () { root.classList.remove("bild-laedt"); bild.alt = "Faksimile konnte nicht geladen werden"; };
      root.classList.add("bild-laedt");
      bild.src = s.surface.bild;
    }
    var zh = "";
    s.zeilen.forEach(function (z, zi) {
      if (!z.zone) return;
      var W = z.zone.surface.breite, H = z.zone.surface.hoehe;
      zh += '<div class="zone" data-z="' + zi + '" style="left:' + (z.zone.x0 / W * 100) + "%;top:" + (z.zone.y0 / H * 100) +
        "%;width:" + ((z.zone.x1 - z.zone.x0) / W * 100) + "%;height:" + ((z.zone.y1 - z.zone.y0) / H * 100) + '%"></div>';
    });
    zonenEl.innerHTML = zh;

    // Text
    var th = "", trefferZahl = 0;
    if (!s.zeilen.length) {
      th = '<p class="leerseite">Auf dieser Seite wurde kein Text erkannt – meist ist es eine Abbildung, ein Aktendeckel oder eine leere Seite.</p>';
    }
    s.zeilen.forEach(function (z, zi) {
      var r = zeileHTML(z);
      trefferZahl += r.treffer;
      var cls = "z" + (z.absatz && zi > 0 ? " absatz" : "") + (z.zone && z.zone.cert !== null && z.zone.cert < 0.5 ? " schwach" : "");
      th += '<span class="' + cls + '" data-z="' + zi + '">' + (r.html || "&nbsp;") + "</span>";
    });
    trans.innerHTML = th;
    trans.scrollTop = 0;

    // Angaben
    var a = [];
    a.push("<span>Seite " + (index + 1) + " von " + daten.seiten.length + "</span>");
    if (s.cert !== null) a.push("<span>OCR-Konfidenz " + Math.round(s.cert * 100) + " %</span>");
    if (s.daten.length) a.push("<span>Erkannte Daten: " + s.daten.map(TEI.datum).join(", ") + "</span>");
    if (suchQ) {
      a.push('<span class="suchhinweis">' + (trefferZahl ? trefferZahl + (trefferZahl === 1 ? " Treffer" : " Treffer") : "Kein Treffer") +
        " für „" + TEI.html(suchQ) + "“ auf dieser Seite" + (trefferSeiten.length ? ' <button type="button" class="textknopf" id="naechster">Nächste Trefferseite</button>' : "") +
        ' <a class="textknopf" href="' + window.location.pathname + "#seite-" + (index + 1) + '">Hervorhebung entfernen</a></span>');
    }
    angaben.innerHTML = a.join("");
    var nb = $("naechster");
    if (nb) nb.addEventListener("click", naechsteTrefferseite);
    var erste = trans.querySelector("mark");
    if (erste) scrolleIn(erste, trans, true);
  }

  function aktiviere(zi, opts) {
    opts = opts || {};
    trans.querySelectorAll(".z.aktiv").forEach(function (e) { e.classList.remove("aktiv"); });
    zonenEl.querySelectorAll(".zone.aktiv").forEach(function (e) { e.classList.remove("aktiv"); });
    if (zi === aktiveZeile && !opts.erzwingen) { aktiveZeile = null; return; }
    aktiveZeile = zi;
    var z = trans.querySelector('.z[data-z="' + zi + '"]'), zone = zonenEl.querySelector('.zone[data-z="' + zi + '"]');
    if (z) { z.classList.add("aktiv"); if (opts.textScrollen) scrolleIn(z, trans, true); }
    if (zone) { zone.classList.add("aktiv"); zoneSichtbar(daten.seiten[index].zeilen[zi].zone); }
  }

  trans.addEventListener("click", function (e) {
    var z = e.target.closest(".z");
    if (z) aktiviere(parseInt(z.getAttribute("data-z"), 10));
  });
  trans.addEventListener("mouseover", function (e) {
    var z = e.target.closest(".z");
    zonenEl.querySelectorAll(".zone.hover").forEach(function (el) { el.classList.remove("hover"); });
    if (z) {
      var zone = zonenEl.querySelector('.zone[data-z="' + z.getAttribute("data-z") + '"]');
      if (zone) zone.classList.add("hover");
    }
  });
  trans.addEventListener("mouseleave", function () {
    zonenEl.querySelectorAll(".zone.hover").forEach(function (el) { el.classList.remove("hover"); });
  });

  /* ---------- Navigation ---------- */
  var trefferSeiten = [];
  function naechsteTrefferseite() {
    if (!trefferSeiten.length) return;
    var n = trefferSeiten.filter(function (i) { return i > index; })[0];
    zeigeSeite(n === undefined ? trefferSeiten[0] : n);
  }
  $("zurueck").addEventListener("click", function () { zeigeSeite(index - 1); });
  $("vor").addEventListener("click", function () { zeigeSeite(index + 1); });
  nrInput.addEventListener("change", function () {
    var n = parseInt(nrInput.value, 10);
    if (!isNaN(n)) zeigeSeite(n - 1);
  });
  $("unsicher").addEventListener("change", function (e) {
    trans.classList.toggle("ohne-unsicher", !e.target.checked);
  });
  document.addEventListener("keydown", function (e) {
    var t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowLeft") { zeigeSeite(index - 1); e.preventDefault(); }
    else if (e.key === "ArrowRight") { zeigeSeite(index + 1); e.preventDefault(); }
  });
  window.addEventListener("hashchange", function () {
    var i = seiteAusHash();
    if (i !== index) zeigeSeite(i, { hash: false });
  });

  /* ---------- Start ---------- */
  TEI.laden(root.getAttribute("data-xml")).then(function (d) {
    daten = d;
    gesamtEl.textContent = "von " + d.seiten.length;
    nrInput.max = d.seiten.length;
    if (suchMuster.length) {
      d.seiten.forEach(function (s, i) {
        if (TEI.treffer(TEI.seitenText(s), suchMuster, unscharf).length) trefferSeiten.push(i);
      });
    }
    var lh = "";
    d.seiten.forEach(function (s, i) {
      var hat = trefferSeiten.indexOf(i) >= 0;
      lh += '<li><button type="button" data-i="' + i + '"' + (hat ? ' class="hat-treffer"' : "") +
        ' aria-label="Seite ' + (i + 1) + (hat ? ", mit Treffer" : "") + '">' +
        (mitBild && s.surface && s.surface.vorschau ? '<img src="' + s.surface.vorschau + '" alt="" loading="lazy">' : "") +
        "<span>" + (i + 1) + "</span></button></li>";
    });
    leiste.innerHTML = lh;
    leiste.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-i]");
      if (b) zeigeSeite(parseInt(b.getAttribute("data-i"), 10));
    });
    root.setAttribute("aria-busy", "false");
    var start = seiteAusHash();
    if (!window.location.hash && trefferSeiten.length) start = trefferSeiten[0];
    zeigeSeite(start);
  }).catch(function (err) {
    trans.innerHTML = '<p class="fehler">' + TEI.html(err.message) + "</p>";
    root.setAttribute("aria-busy", "false");
  });
})();
