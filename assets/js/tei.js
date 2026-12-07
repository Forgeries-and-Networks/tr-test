/* Liest die TEI-Dateien dieser Site und stellt Such-Hilfsfunktionen bereit.
   Wird von viewer.js und suche.js genutzt. Keine Abhängigkeiten. */
(function () {
  "use strict";
  var TEI_NS = "http://www.tei-c.org/ns/1.0";
  var XML_NS = "http://www.w3.org/XML/1998/namespace";

  /* ---------- Sprache ---------- */
  var LANG = /^en/i.test(document.documentElement.lang || "") ? "en" : "de";
  var TEXTE = {
    de: {
      xml_kaputt: "Die XML-Datei ist nicht wohlgeformt: {0}",
      xml_fehlt: "Die Datei {0} konnte nicht geladen werden (HTTP {1}).",
      faks_alt: "Faksimile der Seite {0}",
      faks_fehler: "Faksimile konnte nicht geladen werden",
      leer: "Auf dieser Seite wurde kein Text erkannt – meist ist es eine Abbildung, ein Aktendeckel oder eine leere Seite.",
      seite_von: "Seite {0} von {1}",
      konf: "OCR-Konfidenz {0} %",
      daten: "Erkannte Daten: {0}",
      treffer_0: "Kein Treffer für „{0}“ auf dieser Seite",
      treffer_1: "1 Treffer für „{0}“ auf dieser Seite",
      treffer_n: "{1} Treffer für „{0}“ auf dieser Seite",
      naechste_trefferseite: "Nächste Trefferseite",
      hervorhebung_weg: "Hervorhebung entfernen",
      datum_title: "Erkanntes Datum: {0}",
      von_n: "von {0}",
      seite_n: "Seite {0}",
      mit_treffer: ", mit Treffer",
      lade_alle_n: "Lade die Texte aller Bestände … ({0} von {1})",
      eingabe_fehlt: "Gib einen Suchbegriff ein oder wähle Bestand oder Jahr.",
      suche_laeuft: "Suche …",
      nichts: "Keine Seite gefunden. Versuche eine Schreibvariante oder einen Wortteil mit Stern, z. B. „Elfenb*“.",
      fund_1: "{0} Fundstelle", fund_n: "{0} Fundstellen",
      seiten_1: "{0} Seite", seiten_n: "{0} Seiten",
      best_1: "{0} Bestand", best_n: "{0} Beständen",
      status: "{0} auf {1} in {2}.",
      status_ohne: "{0} in {1}.",
      weitere: "und {0} weitere",
      start_hinweis: "Gib einen Suchbegriff ein. Die Texte werden beim ersten Suchen geladen.",
      geladen: "Alle {0} Bestände geladen. Gib einen Suchbegriff ein.",
      monate: ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"]
    },
    en: {
      xml_kaputt: "The XML file is not well-formed: {0}",
      xml_fehlt: "The file {0} could not be loaded (HTTP {1}).",
      faks_alt: "Facsimile of page {0}",
      faks_fehler: "The facsimile could not be loaded",
      leer: "No text was recognised on this page – usually it is an illustration, a file cover or a blank page.",
      seite_von: "Page {0} of {1}",
      konf: "OCR confidence {0} %",
      daten: "Dates found: {0}",
      treffer_0: "No hit for “{0}” on this page",
      treffer_1: "1 hit for “{0}” on this page",
      treffer_n: "{1} hits for “{0}” on this page",
      naechste_trefferseite: "Next page with hits",
      hervorhebung_weg: "Remove highlighting",
      datum_title: "Recognised date: {0}",
      von_n: "of {0}",
      seite_n: "Page {0}",
      mit_treffer: ", with hits",
      lade_alle_n: "Loading the texts of all holdings … ({0} of {1})",
      eingabe_fehlt: "Enter a search term or choose a holding or a year.",
      suche_laeuft: "Searching …",
      nichts: "No pages found. The texts are in German: try a German word, a spelling variant or part of a word with an asterisk, e.g. “Elfenb*”.",
      fund_1: "{0} hit", fund_n: "{0} hits",
      seiten_1: "{0} page", seiten_n: "{0} pages",
      best_1: "{0} holding", best_n: "{0} holdings",
      status: "{0} on {1} in {2}.",
      status_ohne: "{0} in {1}.",
      weitere: "and {0} more",
      start_hinweis: "Enter a search term in German. The texts are loaded with the first search.",
      geladen: "All {0} holdings loaded. Enter a search term in German.",
      monate: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
    }
  };
  function t(key) {
    var s = TEXTE[LANG][key], args = Array.prototype.slice.call(arguments, 1);
    if (s === undefined) return key;
    return String(s).replace(/\{(\d)\}/g, function (m, i) { return args[+i] !== undefined ? args[+i] : m; });
  }
  function n(zahl, basis) { return t(basis + (zahl === 1 ? "_1" : "_n"), zahl); }

  /* Sprachumschalter: aktuelle Seite, Suche und Seitennummer mitnehmen */
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[data-sprachwechsel]");
    if (a) a.href = a.href.split(/[?#]/)[0] + window.location.search + window.location.hash;
  });

  function kinder(el, name) {
    var out = [];
    for (var n = el.firstElementChild; n; n = n.nextElementSibling) {
      if (n.namespaceURI === TEI_NS && (!name || n.localName === name)) out.push(n);
    }
    return out;
  }
  function xmlId(el) { return el.getAttributeNS(XML_NS, "id") || el.getAttribute("xml:id"); }
  function zahl(v) { var f = parseFloat(v); return isNaN(f) ? null : f; }

  /* Wandelt den Inhalt einer Zeile in eine flache Liste von Teilen um:
     {t: "text"|"u"|"d", text, cert, when} */
  function parseAb(ab, zonen, seite) {
    var zeile = null;
    function neueZeile(facs) {
      zeile = { zone: facs ? zonen[facs.replace(/^#/, "")] || null : null, teile: [] };
      seite.zeilen.push(zeile);
    }
    function text(t, extra) {
      if (!zeile) {
        if (!t.trim()) return;  // Leerraum vor der ersten Zeile eines Blocks
        neueZeile(null);
      }
      t = t.replace(/\s+/g, " ");
      if (!t) return;
      var teil = { t: "text", text: t };
      if (extra) for (var k in extra) teil[k] = extra[k];
      zeile.teile.push(teil);
    }
    function lauf(node, ctx) {
      for (var n = node.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) { text(n.nodeValue, ctx); continue; }
        if (n.nodeType !== 1) continue;
        var name = n.localName;
        if (name === "lb") { neueZeile(n.getAttribute("facs")); continue; }
        if (name === "unclear") {
          var c = {}; for (var k in ctx || {}) c[k] = ctx[k];
          c.unsicher = true; c.cert = zahl(n.getAttribute("cert"));
          lauf(n, c); continue;
        }
        if (name === "date") {
          var d = {}; for (var k2 in ctx || {}) d[k2] = ctx[k2];
          d.when = n.getAttribute("when");
          lauf(n, d); continue;
        }
        lauf(n, ctx);
      }
    }
    lauf(ab, null);
  }

  function parse(xmlText, xmlUrl) {
    var doc = new DOMParser().parseFromString(xmlText, "application/xml");
    var fehler = doc.getElementsByTagName("parsererror");
    if (fehler.length) throw new Error(t("xml_kaputt", fehler[0].textContent.slice(0, 200)));
    var tei = doc.documentElement;
    var titel = (tei.getElementsByTagNameNS(TEI_NS, "title")[0] || {}).textContent || "";
    var seiten = [], nachSurface = {}, zonen = {};
    var facs = tei.getElementsByTagNameNS(TEI_NS, "facsimile")[0];
    if (facs) {
      kinder(facs, "surface").forEach(function (s) {
        var g = kinder(s, "graphic")[0];
        var url = g ? new URL(g.getAttribute("url"), xmlUrl).href : null;
        var info = {
          id: xmlId(s), n: s.getAttribute("n"),
          breite: zahl(s.getAttribute("lrx")) || 1, hoehe: zahl(s.getAttribute("lry")) || 1,
          bild: url, vorschau: url ? url.replace(/\.jpg$/, "_thumb.jpg") : null,
          beschreibung: (kinder(s, "desc")[0] || {}).textContent || ""
        };
        nachSurface[info.id] = info;
        kinder(s, "zone").forEach(function (z) {
          zonen[xmlId(z)] = {
            id: xmlId(z), x0: zahl(z.getAttribute("ulx")), y0: zahl(z.getAttribute("uly")),
            x1: zahl(z.getAttribute("lrx")), y1: zahl(z.getAttribute("lry")),
            cert: zahl(z.getAttribute("cert")), surface: info
          };
        });
      });
    }
    var body = tei.getElementsByTagNameNS(TEI_NS, "body")[0];
    var aktuell = null;
    function lauf(el) {
      kinder(el).forEach(function (k) {
        if (k.localName === "pb") {
          var sid = (k.getAttribute("facs") || "").replace(/^#/, "");
          aktuell = {
            n: k.getAttribute("n") || String(seiten.length + 1), index: seiten.length,
            cert: zahl(k.getAttribute("cert")), surface: nachSurface[sid] || null, zeilen: []
          };
          seiten.push(aktuell);
        } else if (k.localName === "ab" || k.localName === "p") {
          if (!aktuell) { aktuell = { n: "1", index: 0, cert: null, surface: null, zeilen: [] }; seiten.push(aktuell); }
          var vorher = aktuell.zeilen.length;
          parseAb(k, zonen, aktuell);
          if (aktuell.zeilen.length > vorher) aktuell.zeilen[vorher].absatz = true;
        } else {
          lauf(k);
        }
      });
    }
    if (body) lauf(body);
    seiten.forEach(function (s) {
      s.zeilen = s.zeilen.filter(function (z) { return z.teile.length; });
      s.zeilen.forEach(function (z) {
        // Leerraum am Zeilenrand entfernen
        var t = z.teile;
        t[0].text = t[0].text.replace(/^\s+/, "");
        t[t.length - 1].text = t[t.length - 1].text.replace(/\s+$/, "");
        z.text = t.map(function (x) { return x.text; }).join("");
      });
      s.zeilen = s.zeilen.filter(function (z) { return z.text.length; });
      s.daten = [];
      s.zeilen.forEach(function (z) { z.teile.forEach(function (t) { if (t.when && s.daten.indexOf(t.when) < 0) s.daten.push(t.when); }); });
      s.jahr = s.daten.length ? parseInt(s.daten[0].slice(0, 4), 10) : null;
    });
    return { titel: titel, seiten: seiten, url: xmlUrl };
  }

  var cache = {};
  function laden(url) {
    var abs = new URL(url, window.location.href).href;
    if (!cache[abs]) {
      cache[abs] = fetch(abs).then(function (r) {
        if (!r.ok) throw new Error(t("xml_fehlt", url, r.status));
        return r.text();
      }).then(function (t) { return parse(t, abs); });
    }
    return cache[abs];
  }

  /* ---------- Suche ---------- */
  var FALT = { "ä": "a", "ö": "o", "ü": "u", "ß": "ss", "ſ": "s", "æ": "ae", "œ": "oe" };

  /* Normalisiert Text und liefert eine Abbildung von Normal- auf Originalpositionen. */
  function normalisieren(text, unscharf) {
    var aus = "", map = [];
    for (var i = 0; i < text.length; i++) {
      var ch = text[i].toLowerCase();
      if (unscharf) {
        if (FALT[ch]) ch = FALT[ch];
        else ch = ch.normalize("NFD").replace(/[̀-ͯ]/g, "");
      }
      for (var j = 0; j < ch.length; j++) { aus += ch[j]; map.push(i); }
    }
    map.push(text.length);
    return { s: aus, map: map };
  }

  function escapeRe(s) { return s.replace(/[.+^${}()|[\]\\]/g, "\\$&"); }

  /* Zerlegt die Eingabe in Begriffe; Anführungszeichen halten Wortfolgen zusammen. */
  function begriffe(eingabe) {
    var out = [], re = /[„"“]([^"“”„]+)["”“]|(\S+)/g, m;
    while ((m = re.exec(eingabe))) {
      var b = (m[1] || m[2] || "").trim();
      if (b) out.push(b);
    }
    return out;
  }

  function muster(eingabe, unscharf) {
    return begriffe(eingabe).map(function (b) {
      var n = normalisieren(b, unscharf).s;
      var src = escapeRe(n).replace(/\*/g, "[^\\s]*").replace(/\?/g, "[^\\s]").replace(/\s+/g, "\\s+");
      return new RegExp(src, "g");
    });
  }

  /* Findet alle Treffer der Muster in einem Text; gibt Bereiche [start, ende) im Originaltext zurück. */
  function treffer(text, muster, unscharf) {
    var norm = normalisieren(text, unscharf), bereiche = [];
    muster.forEach(function (re) {
      re.lastIndex = 0;
      var m;
      while ((m = re.exec(norm.s))) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        bereiche.push([norm.map[m.index], norm.map[m.index + m[0].length - 1] + 1]);
      }
    });
    bereiche.sort(function (a, b) { return a[0] - b[0]; });
    return bereiche;
  }

  /* Seitentext mit zusammengezogenen Trennungen am Zeilenende. */
  function seitenText(seite) {
    var out = "";
    seite.zeilen.forEach(function (z, i) {
      var t = z.text;
      if (i === 0) { out = t; return; }
      if (/[-¬]$/.test(out) && /^[a-zäöüß]/.test(t)) out = out.replace(/[-¬]$/, "") + t;
      else out += (z.absatz ? "\n" : " ") + t;
    });
    return out;
  }

  function html(s) {
    return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
  }

  function seitenDatum(when) {
    if (!when) return "";
    var mon = TEXTE[LANG].monate, p = when.split("-");
    if (p.length === 3) return LANG === "en"
      ? parseInt(p[2], 10) + " " + mon[parseInt(p[1], 10) - 1] + " " + p[0]
      : parseInt(p[2], 10) + ". " + mon[parseInt(p[1], 10) - 1] + " " + p[0];
    if (p.length === 2) return mon[parseInt(p[1], 10) - 1] + " " + p[0];
    return p[0];
  }

  window.TEI = {
    laden: laden, parse: parse, normalisieren: normalisieren, muster: muster, treffer: treffer,
    begriffe: begriffe, seitenText: seitenText, html: html, datum: seitenDatum,
    t: t, n: n, lang: LANG
  };
})();
