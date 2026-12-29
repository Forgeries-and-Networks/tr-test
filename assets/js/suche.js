/* Volltextsuche über alle TEI-Dateien. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var form = $("suchformular"), status = $("status"), ziel = $("treffer");
  var ladefehler = $("ladefehler"), varianten = $("varianten");
  var bestaende = window.BESTAENDE || [];
  var durchgang = 0;  // nur der jüngste Durchgang darf Meldungen und Ergebnisse schreiben
  var MAX_STELLEN = 3, KONTEXT = 70;

  // Formular aus der URL vorbelegen
  var p = new URLSearchParams(window.location.search);
  $("q").value = p.get("q") || "";
  $("bestand").value = p.get("bestand") || "";
  $("von").value = p.get("von") || "";
  $("bis").value = p.get("bis") || "";
  $("unscharf").checked = p.get("unscharf") !== "0";

  /* Lädt die Bestände einzeln: Fällt eine Datei aus, bleiben die übrigen durchsuchbar.
     Ergebnis: Liste {bestand, daten} bzw. {bestand, fehler}. */
  function laden(liste, nr) {
    var fertig = 0;
    return Promise.all(liste.map(function (b) {
      return TEI.laden(b.xml).then(function (d) {
        return { bestand: b, daten: d };
      }, function (err) {
        return { bestand: b, fehler: err };
      }).then(function (eintrag) {
        fertig++;
        if (nr === durchgang && fertig < liste.length) status.textContent = TEI.t("lade_alle_n", fertig, liste.length);
        return eintrag;
      });
    }));
  }

  function zeigeLadefehler(eintraege) {
    var fehlt = eintraege.filter(function (e) { return e.fehler; });
    ladefehler.hidden = !fehlt.length;
    ladefehler.textContent = "";
    if (!fehlt.length) return;
    var namen = fehlt.map(function (e) { return e.bestand.titel; }).join("; ");
    ladefehler.textContent = TEI.t(fehlt.length === 1 ? "ladefehler_1" : "ladefehler_n", fehlt.length, namen) + " ";
    var knopf = document.createElement("button");
    knopf.type = "button";
    knopf.className = "textknopf";
    knopf.textContent = TEI.t("nochmal");
    knopf.addEventListener("click", start);
    ladefehler.appendChild(knopf);
  }

  function adresse(f) {
    var np = new URLSearchParams();
    if (f.q) np.set("q", f.q);
    if (f.bestand) np.set("bestand", f.bestand);
    if (!isNaN(f.von)) np.set("von", f.von);
    if (!isNaN(f.bis)) np.set("bis", f.bis);
    if (!f.unscharf) np.set("unscharf", "0");
    return window.location.pathname + (np.toString() ? "?" + np : "");
  }

  /* Durchsucht die geladenen Bestände; ohne Suchwörter zählen alle Seiten, die zum Filter passen. */
  function durchsuchen(eintraege, q, f) {
    var muster = TEI.muster(q, f.unscharf), jahrFilter = !isNaN(f.von) || !isNaN(f.bis);
    var erg = { gruppen: [], seiten: 0, stellen: 0 };
    eintraege.forEach(function (eintrag) {
      if (eintrag.fehler) return;
      var hits = [];
      eintrag.daten.seiten.forEach(function (s) {
        if (jahrFilter) {
          if (s.jahr === null) return;
          if (!isNaN(f.von) && s.jahr < f.von) return;
          if (!isNaN(f.bis) && s.jahr > f.bis) return;
        }
        var bereiche = TEI.alleTreffer(TEI.seitenText(s), muster, f.unscharf);
        if (!bereiche) return;
        hits.push({ seite: s, bereiche: bereiche });
        erg.stellen += bereiche.length;
      });
      if (hits.length) { erg.gruppen.push({ eintrag: eintrag, hits: hits }); erg.seiten += hits.length; }
    });
    return erg;
  }

  /* Bietet die Suche nach Wortanfang (Uhr*) und Wortteil (*Uhr*) an, wenn sie mehr findet. */
  function zeigeVarianten(eintraege, f, bisher) {
    varianten.hidden = true;
    varianten.textContent = "";
    var links = [];
    ["ende", "beide"].forEach(function (wo) {
      var q = TEI.mitStern(f.q, wo);
      if (!q) return;
      var erg = durchsuchen(eintraege, q, f);
      if (erg.stellen <= bisher) return;
      bisher = erg.stellen;
      links.push('<a href="' + TEI.html(adresse({ q: q, bestand: f.bestand, von: f.von, bis: f.bis, unscharf: f.unscharf })) + '">' +
        TEI.html(q) + "</a> (" + TEI.t("variante", TEI.n(erg.stellen, "fund"), TEI.n(erg.seiten, "seiten")) + ")");
    });
    if (!links.length) return;
    varianten.innerHTML = TEI.t("variante_anfang") + " " + links.join(", ");
    varianten.hidden = false;
  }

  function stelle(text, bereich) {
    var a = Math.max(0, bereich[0] - KONTEXT), e = Math.min(text.length, bereich[1] + KONTEXT);
    // an Wortgrenzen ausrichten
    if (a > 0) { var lz = text.lastIndexOf(" ", bereich[0] - KONTEXT + 12); if (lz > a - 15 && lz >= 0) a = lz + 1; }
    if (e < text.length) { var nz = text.indexOf(" ", e - 10); if (nz > 0 && nz < e + 15) e = nz; }
    return { a: a, e: e };
  }
  function ausschnittHTML(text, bereiche, a, e) {
    var out = a > 0 ? "… " : "", c = a;
    bereiche.forEach(function (b) {
      if (b[1] <= a || b[0] >= e || b[0] < c) return;
      out += TEI.html(text.slice(c, b[0])) + "<mark>" + TEI.html(text.slice(b[0], b[1])) + "</mark>";
      c = b[1];
    });
    out += TEI.html(text.slice(c, e)) + (e < text.length ? " …" : "");
    return out.replace(/\n/g, " ");
  }

  function suchen() {
    var f = {
      q: $("q").value.trim(), bestand: $("bestand").value, unscharf: $("unscharf").checked,
      von: parseInt($("von").value, 10), bis: parseInt($("bis").value, 10)
    };
    var nr = ++durchgang, mitWort = TEI.muster(f.q, f.unscharf).length > 0;
    history.replaceState(null, "", adresse(f));
    varianten.hidden = true;

    if (!mitWort && isNaN(f.von) && isNaN(f.bis) && !f.bestand) {
      status.textContent = TEI.t("eingabe_fehlt");
      ladefehler.hidden = true;
      ziel.innerHTML = "";
      return;
    }
    status.textContent = TEI.t("suche_laeuft");
    var liste = bestaende.filter(function (b) { return !f.bestand || b.slug === f.bestand; });
    laden(liste, nr).then(function (eintraege) {
      if (nr !== durchgang) return;
      zeigeLadefehler(eintraege);
      var erg = durchsuchen(eintraege, f.q, f), gruppen = erg.gruppen;
      if (mitWort) zeigeVarianten(eintraege, f, erg.stellen);

      if (!erg.seiten) {
        status.textContent = TEI.t(mitWort ? "nichts" : "nichts_filter");
        ziel.innerHTML = "";
        return;
      }
      status.textContent = mitWort
        ? TEI.t("status", TEI.n(erg.stellen, "fund"), TEI.n(erg.seiten, "seiten"), TEI.n(gruppen.length, "best"))
        : TEI.t("status_ohne", TEI.n(erg.seiten, "seiten"), TEI.n(gruppen.length, "best"));

      var h = "";
      var qParam = mitWort ? "?q=" + encodeURIComponent(f.q) + (f.unscharf ? "" : "&unscharf=0") : "";
      gruppen.forEach(function (g) {
        var b = g.eintrag.bestand;
        h += '<section class="treffergruppe"><h2><a href="' + b.url + qParam + '">' + TEI.html(b.titel) + "</a></h2>" +
          '<p class="gruppenzahl">' + TEI.n(g.hits.length, "seiten") + "</p><ol class=\"trefferliste\">";
        g.hits.forEach(function (hit) {
          var s = hit.seite, text = TEI.seitenText(s), stellen = [];
          if (hit.bereiche.length) {
            var letzteE = -1;
            hit.bereiche.forEach(function (ber) {
              if (stellen.length >= MAX_STELLEN || ber[0] < letzteE) return;
              var st = stelle(text, ber);
              stellen.push(ausschnittHTML(text, hit.bereiche, st.a, st.e));
              letzteE = st.e;
            });
          } else {
            stellen.push(TEI.html(text.slice(0, 180)) + (text.length > 180 ? " …" : ""));
          }
          var mehr = hit.bereiche.length > stellen.length ? '<span class="mehr">' + TEI.t("weitere", hit.bereiche.length - stellen.length) + "</span>" : "";
          h += '<li><a class="seitenlink" href="' + b.url + qParam + "#seite-" + (s.index + 1) + '">' +
            '<span class="sn">' + TEI.t("seite_n", s.index + 1) + "</span>" +
            (s.daten.length ? '<span class="sd">' + TEI.datum(s.daten[0]) + "</span>" : "") + "</a>" +
            '<div class="stellen" lang="de">' + stellen.map(function (x) { return "<p>" + x + "</p>"; }).join("") + mehr + "</div></li>";
        });
        h += "</ol></section>";
      });
      ziel.innerHTML = h;
    }).catch(function (err) {
      if (nr === durchgang) status.textContent = err.message;
    });
  }

  /* Ohne Suchanfrage in der Adresse: Texte schon laden, damit die erste Suche schnell ist. */
  function vorladen() {
    var nr = ++durchgang;
    laden(bestaende, nr).then(function (eintraege) {
      if (nr !== durchgang) return;
      zeigeLadefehler(eintraege);
      status.textContent = TEI.t("geladen");
    });
  }
  function start() {
    if (window.location.search.length > 1) suchen(); else vorladen();
  }

  form.addEventListener("submit", function (e) { e.preventDefault(); suchen(); });
  ["bestand", "unscharf"].forEach(function (id) { $(id).addEventListener("change", suchen); });
  ["von", "bis"].forEach(function (id) { $(id).addEventListener("change", suchen); });

  start();
})();
