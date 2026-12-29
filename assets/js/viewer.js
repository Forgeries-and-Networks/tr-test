/* Seitenbetrachter: Faksimile und Transkription eines Bestands. */
(function () {
  "use strict";
  var root = document.getElementById("viewer");
  if (!root) return;
  var $ = function (id) { return document.getElementById(id); };
  var leiste = $("leiste"), buehne = $("buehne"), blatt = $("blatt"), bild = $("blattbild"), zonenEl = $("zonen");
  var trans = $("transkription"), angaben = $("seitenangaben"), nrInput = $("seitennr"), gesamtEl = $("seitengesamt");
  var meldung = $("meldung"), unsicherWahl = $("unsicher");
  var mitBild = window.SITE ? window.SITE.faksimile !== false : true;
  if (!mitBild) root.classList.add("ohne-bild");

  var params = new URLSearchParams(window.location.search);
  var suchQ = (params.get("q") || "").trim();
  var unscharf = params.get("unscharf") !== "0";
  var suchMuster = suchQ ? TEI.muster(suchQ, unscharf) : [];

  var daten = null, index = 0, aktiveZeile = null;
  var ansicht = { s: 1, x: 0, y: 0, eingepasst: true };
  var gestapelt = window.matchMedia("(max-width: 960px)");  // Bild über dem Text, die Seite selbst scrollt

  function seiteAusHash() {
    var m = /seite-(\d+)/.exec(window.location.hash);
    return m ? parseInt(m[1], 10) - 1 : 0;
  }

  /* ---------- Faksimile: Zoom und Verschieben ---------- */
  function anwenden() {
    // Ein Rand des Bildes bleibt immer sichtbar
    var rand = 60, bw = blatt.offsetWidth * ansicht.s, bh = blatt.offsetHeight * ansicht.s;
    ansicht.x = Math.max(rand - bw, Math.min(buehne.clientWidth - rand, ansicht.x));
    ansicht.y = Math.max(rand - bh, Math.min(buehne.clientHeight - rand, ansicht.y));
    // Vergrößert gehört die Berührung dem Bild, eingepasst scrollt sie die Seite (siehe site.css)
    buehne.classList.toggle("vergroessert", !ansicht.eingepasst);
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
    if (gestapelt.matches && ansicht.eingepasst && !e.ctrlKey) return;
    e.preventDefault();
    var r = buehne.getBoundingClientRect();
    zoomUm(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  buehne.addEventListener("dblclick", function (e) {
    var r = buehne.getBoundingClientRect();
    zoomUm(1.6, e.clientX - r.left, e.clientY - r.top);
  });
  buehne.addEventListener("keydown", function (e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    var weg = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (e.key === "+" || e.key === "=") zoomUm(1.25);
    else if (e.key === "-") zoomUm(0.8);
    else if (e.key === "0") einpassen();
    else if (weg && !ansicht.eingepasst) {
      ansicht.x += weg[0] * 80; ansicht.y += weg[1] * 80;
      anwenden();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });

  /* Ziehen mit einem Zeiger, Zoomen mit zwei Fingern */
  var zeiger = {}, zug = null, griff = null;
  function finger() { return Object.keys(zeiger).map(function (id) { return zeiger[id]; }); }
  function neuerZug(z, bewegt) {
    zug = { x: z.x, y: z.y, ox: ansicht.x, oy: ansicht.y, bewegt: bewegt, nurTippen: z.touch && ansicht.eingepasst };
  }
  function neuerGriff() {
    var f = finger(), r = buehne.getBoundingClientRect();
    return { abstand: Math.hypot(f[0].x - f[1].x, f[0].y - f[1].y) || 1,
      x: (f[0].x + f[1].x) / 2 - r.left, y: (f[0].y + f[1].y) / 2 - r.top };
  }
  buehne.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    zeiger[e.pointerId] = { x: e.clientX, y: e.clientY, touch: e.pointerType === "touch" };
    buehne.setPointerCapture(e.pointerId);
    var f = finger();
    if (f.length === 1) neuerZug(f[0], false);
    else if (f.length === 2) { zug = null; griff = neuerGriff(); }
  });
  buehne.addEventListener("pointermove", function (e) {
    var z = zeiger[e.pointerId];
    if (!z) return;
    z.x = e.clientX; z.y = e.clientY;
    if (griff) {
      var g = neuerGriff();
      ansicht.x += g.x - griff.x; ansicht.y += g.y - griff.y;
      zoomUm(g.abstand / griff.abstand, g.x, g.y);
      griff = g;
      return;
    }
    if (!zug) return;
    var dx = z.x - zug.x, dy = z.y - zug.y;
    if (Math.abs(dx) + Math.abs(dy) > (z.touch ? 10 : 3)) zug.bewegt = true;
    if (!zug.bewegt || zug.nurTippen) return;
    buehne.classList.add("zieht");
    ansicht.x = zug.ox + dx; ansicht.y = zug.oy + dy; ansicht.eingepasst = false;
    anwenden();
  });
  function zeigerEnde(e) {
    if (!zeiger[e.pointerId]) return;
    delete zeiger[e.pointerId];
    var f = finger(), warKlick = zug && !zug.bewegt && e.type === "pointerup";
    if (griff) {
      griff = f.length === 2 ? neuerGriff() : null;
      zug = null;
      if (f.length === 1) neuerZug(f[0], true);
      return;
    }
    zug = null;
    buehne.classList.remove("zieht");
    if (warKlick) {
      var z = document.elementsFromPoint(e.clientX, e.clientY).filter(function (el) { return el.classList.contains("zone"); })[0];
      if (z) aktiviere(parseInt(z.getAttribute("data-z"), 10), { textScrollen: true });
    }
  }
  buehne.addEventListener("pointerup", zeigerEnde);
  buehne.addEventListener("pointercancel", zeigerEnde);
  // Zwei Finger zoomen das Faksimile, nicht die Seite
  ["touchstart", "touchmove"].forEach(function (art) {
    buehne.addEventListener(art, function (e) {
      if (e.touches.length > 1 && e.cancelable) e.preventDefault();
    }, { passive: false });
  });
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
      h = '<span class="unsicher"' + (k !== null ? ' title="' + TEI.html(TEI.t("konf", k)) + '"' : "") + ">" + h + "</span>";
    }
    if (teil.when) {
      var art = { berichtigt: "datum_berichtigt", nebendatum: "datum_nebendatum" }[teil.datumsart] || "datum_title";
      h = '<time datetime="' + TEI.html(teil.when) + '" title="' + TEI.html(TEI.t(art, TEI.datum(teil.when))) + '">' + h + "</time>";
    }
    return h;
  }
  /* bereiche: Suchtreffer innerhalb der Zeile. Ohne unsichere Wörter steht an ihrer Stelle „[…]“;
     Wörter mit Suchtreffer bleiben sichtbar. */
  function zeileHTML(zeile, bereiche, mitUnsicheren) {
    var pos = 0, out = "", weg = 0, luecke = "";
    function auslassung() {
      if (weg) out += '<span class="ausgelassen" title="' + TEI.html(TEI.n(weg, "ausgelassen")) + '">[…]</span>';
      out += luecke;
      weg = 0; luecke = "";
    }
    zeile.teile.forEach(function (teil) {
      var start = pos, ende = pos + teil.text.length, inhalt = "", c = start, getroffen = false;
      pos = ende;
      bereiche.forEach(function (b) {
        var a = Math.max(b[0], c), e = Math.min(b[1], ende);
        if (a >= e) return;
        getroffen = true;
        inhalt += TEI.html(teil.text.slice(c - start, a - start)) + "<mark>" + TEI.html(teil.text.slice(a - start, e - start)) + "</mark>";
        c = e;
      });
      if (!mitUnsicheren && teil.unsicher && !getroffen) { weg++; luecke = ""; return; }
      if (weg && !teil.text.trim()) { luecke = teil.text; return; }  // Leerraum zwischen zwei Auslassungen
      auslassung();
      out += teilHTML(teil, inhalt + TEI.html(teil.text.slice(c - start)));
    });
    auslassung();
    return out;
  }

  function schreibeText() {
    var s = daten.seiten[index], th = "";
    if (!s.zeilen.length) th = '<p class="leerseite" lang="' + TEI.lang + '">' + TEI.html(TEI.t("leer")) + "</p>";
    var jeZeile = TEI.aufZeilen(s, suchMuster.length ? TEI.treffer(TEI.seitenText(s), suchMuster, unscharf) : []);
    s.zeilen.forEach(function (z, zi) {
      var cls = "z" + (z.absatz && zi > 0 ? " absatz" : "") + (z.zone && z.zone.cert !== null && z.zone.cert < 0.5 ? " schwach" : "");
      th += '<span class="' + cls + '" data-z="' + zi + '" tabindex="' + (zi === 0 ? 0 : -1) + '">' +
        zeileHTML(z, jeZeile[zi], unsicherWahl.checked) + "</span>";
    });
    trans.innerHTML = th;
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
      bild.alt = TEI.t("faks_alt", index + 1);
      bild.onload = function () {
        blatt.style.width = bild.naturalWidth + "px";
        blatt.style.height = bild.naturalHeight + "px";
        einpassen();
        root.classList.remove("bild-laedt");
      };
      bild.onerror = function () { root.classList.remove("bild-laedt"); bild.alt = TEI.t("faks_fehler"); };
      root.classList.add("bild-laedt");
      bild.src = s.surface.bild;
    }
    var zh = "";
    var fokusImText = trans.contains(document.activeElement);
    s.zeilen.forEach(function (z, zi) {
      if (!z.zone) return;
      var W = z.zone.surface.breite, H = z.zone.surface.hoehe;
      zh += '<div class="zone" data-z="' + zi + '" style="left:' + (z.zone.x0 / W * 100) + "%;top:" + (z.zone.y0 / H * 100) +
        "%;width:" + ((z.zone.x1 - z.zone.x0) / W * 100) + "%;height:" + ((z.zone.y1 - z.zone.y0) / H * 100) + '%"></div>';
    });
    zonenEl.innerHTML = zh;

    // Text
    schreibeText();
    trans.scrollTop = 0;
    if (fokusImText) fokussiereZeile(0);

    // Angaben
    var a = [];
    a.push("<span>" + TEI.t("seite_von", index + 1, daten.seiten.length) + "</span>");
    if (s.cert !== null) a.push("<span>" + TEI.t("konf", Math.round(s.cert * 100)) + "</span>");
    if (s.daten.length) a.push("<span>" + TEI.t("daten", s.daten.map(TEI.datum).join(", ")) + "</span>");
    var ansage = TEI.t("seite_von", index + 1, daten.seiten.length);
    if (suchMuster.length) {
      var gefunden = TEI.alleTreffer(TEI.seitenText(s), suchMuster, unscharf), trefferZahl = gefunden ? gefunden.length : 0;
      var tk = trefferZahl > 1 ? "treffer_n" : trefferZahl === 1 ? "treffer_1" : trans.querySelector("mark") ? "treffer_teil" : "treffer_0";
      ansage += ". " + TEI.t(tk, suchQ, trefferZahl);
      a.push('<span class="suchhinweis">' + TEI.html(TEI.t(tk, suchQ, trefferZahl)) +
        (trefferSeiten.length ? ' <button type="button" class="textknopf" id="naechster">' + TEI.t("naechste_trefferseite") + "</button>" : "") +
        ' <a class="textknopf" href="' + window.location.pathname + "#seite-" + (index + 1) + '">' + TEI.t("hervorhebung_weg") + "</a></span>");
    }
    angaben.innerHTML = a.join("");
    meldung.textContent = ansage;
    var nb = $("naechster");
    if (nb) nb.addEventListener("click", naechsteTrefferseite);
    var erste = trans.querySelector("mark");
    if (erste) scrolleIn(erste, trans, true);
  }

  function aktiviere(zi, opts) {
    opts = opts || {};
    trans.querySelectorAll(".z.aktiv").forEach(function (e) { e.classList.remove("aktiv"); e.removeAttribute("aria-current"); });
    zonenEl.querySelectorAll(".zone.aktiv").forEach(function (e) { e.classList.remove("aktiv"); });
    if (zi === aktiveZeile && !opts.erzwingen) { aktiveZeile = null; return; }
    aktiveZeile = zi;
    var z = trans.querySelector('.z[data-z="' + zi + '"]'), zone = zonenEl.querySelector('.zone[data-z="' + zi + '"]');
    if (z) { z.classList.add("aktiv"); z.setAttribute("aria-current", "true"); if (opts.textScrollen) scrolleIn(z, trans, true); }
    if (zone) { zone.classList.add("aktiv"); zoneSichtbar(daten.seiten[index].zeilen[zi].zone); }
  }

  /* Zeile und Bildausschnitt gehören zusammen: Zeigen oder Fokus hebt die Zone hervor, Klick oder Enter
     markiert sie. Nur eine Zeile ist mit Tab erreichbar, Pfeil auf und ab wechselt die Zeile. */
  function zeigeZone(z) {
    zonenEl.querySelectorAll(".zone.hover").forEach(function (el) { el.classList.remove("hover"); });
    var zone = z && zonenEl.querySelector('.zone[data-z="' + z.getAttribute("data-z") + '"]');
    if (zone) zone.classList.add("hover");
  }
  function fokussiereZeile(zi) {
    var zeilen = trans.querySelectorAll(".z"), z = zeilen[Math.max(0, Math.min(zi, zeilen.length - 1))];
    if (!z) return;
    zeilen.forEach(function (el) { el.tabIndex = el === z ? 0 : -1; });
    z.focus();
  }
  trans.addEventListener("click", function (e) {
    var z = e.target.closest(".z");
    if (!z || String(window.getSelection())) return;  // Text markieren ist kein Klick
    aktiviere(parseInt(z.getAttribute("data-z"), 10));
  });
  trans.addEventListener("keydown", function (e) {
    var z = e.target.closest(".z");
    if (!z || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    var zi = parseInt(z.getAttribute("data-z"), 10);
    if (e.key === "ArrowDown") fokussiereZeile(zi + 1);
    else if (e.key === "ArrowUp") fokussiereZeile(zi - 1);
    else if (e.key === "Home") fokussiereZeile(0);
    else if (e.key === "End") fokussiereZeile(Infinity);
    else if (e.key === "Enter" || e.key === " ") aktiviere(zi);
    else return;
    e.preventDefault();
  });
  trans.addEventListener("focusin", function (e) {
    var z = e.target.closest(".z");
    if (!z) return;
    trans.querySelectorAll('.z[tabindex="0"]').forEach(function (el) { el.tabIndex = -1; });
    z.tabIndex = 0;
    zeigeZone(z);
  });
  trans.addEventListener("focusout", function () { zeigeZone(null); });
  trans.addEventListener("mouseover", function (e) { zeigeZone(e.target.closest(".z")); });
  trans.addEventListener("mouseleave", function () { zeigeZone(null); });

  /* ---------- Navigation ---------- */
  var trefferSeiten = [];
  function naechsteTrefferseite() {
    if (!trefferSeiten.length) return;
    var n = trefferSeiten.filter(function (i) { return i > index; })[0];
    zeigeSeite(n === undefined ? trefferSeiten[0] : n);
    if ($("naechster")) $("naechster").focus();  // der Knopf wurde neu gezeichnet
  }
  $("zurueck").addEventListener("click", function () { zeigeSeite(index - 1); });
  $("vor").addEventListener("click", function () { zeigeSeite(index + 1); });
  nrInput.addEventListener("change", function () {
    var n = parseInt(nrInput.value, 10);
    if (!isNaN(n)) zeigeSeite(n - 1);
  });
  unsicherWahl.addEventListener("change", function () {
    if (!daten) return;
    var oben = trans.scrollTop, aktiv = aktiveZeile;
    schreibeText();
    trans.scrollTop = oben;
    if (aktiv !== null) aktiviere(aktiv, { erzwingen: true });
  });
  document.addEventListener("keydown", function (e) {
    var t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA")) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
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
    gesamtEl.textContent = TEI.t("von_n", d.seiten.length);
    nrInput.max = d.seiten.length;
    if (suchMuster.length) {
      d.seiten.forEach(function (s, i) {
        if (TEI.alleTreffer(TEI.seitenText(s), suchMuster, unscharf)) trefferSeiten.push(i);
      });
    }
    var lh = "";
    d.seiten.forEach(function (s, i) {
      var hat = trefferSeiten.indexOf(i) >= 0;
      lh += '<li><button type="button" data-i="' + i + '"' + (hat ? ' class="hat-treffer"' : "") +
        ' aria-label="' + TEI.t("seite_n", i + 1) + (hat ? TEI.t("mit_treffer") : "") + '">' +
        (mitBild && s.surface && s.surface.vorschau ? '<img src="' + s.surface.vorschau + '" alt="" loading="lazy" width="90" height="' +
          Math.round(90 * s.surface.hoehe / s.surface.breite) + '">' : "") +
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
