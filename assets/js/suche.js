/* Volltextsuche über alle TEI-Dateien. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  var form = $("suchformular"), status = $("status"), ziel = $("treffer");
  var bestaende = window.BESTAENDE || [];
  var geladen = null;
  var MAX_STELLEN = 3, KONTEXT = 70;

  // Formular aus der URL vorbelegen
  var p = new URLSearchParams(window.location.search);
  $("q").value = p.get("q") || "";
  $("bestand").value = p.get("bestand") || "";
  $("von").value = p.get("von") || "";
  $("bis").value = p.get("bis") || "";
  $("unscharf").checked = p.get("unscharf") !== "0";

  function alleLaden() {
    if (geladen) return geladen;
    var fertig = 0;
    geladen = Promise.all(bestaende.map(function (b) {
      return TEI.laden(b.xml).then(function (d) {
        fertig++;
        status.textContent = "Lade die Texte aller Bestände … (" + fertig + " von " + bestaende.length + ")";
        d.seiten.forEach(function (s) { s.volltext = TEI.seitenText(s); });
        return { bestand: b, daten: d };
      });
    }));
    return geladen;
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
    var q = $("q").value.trim(), best = $("bestand").value, unscharf = $("unscharf").checked;
    var von = parseInt($("von").value, 10), bis = parseInt($("bis").value, 10);
    var jahrFilter = !isNaN(von) || !isNaN(bis);
    // URL aktualisieren
    var np = new URLSearchParams();
    if (q) np.set("q", q);
    if (best) np.set("bestand", best);
    if (!isNaN(von)) np.set("von", von);
    if (!isNaN(bis)) np.set("bis", bis);
    if (!unscharf) np.set("unscharf", "0");
    history.replaceState(null, "", window.location.pathname + (np.toString() ? "?" + np : ""));

    if (!q && !jahrFilter && !best) {
      status.textContent = "Gib einen Suchbegriff ein oder wähle Bestand oder Jahr.";
      ziel.innerHTML = "";
      return;
    }
    status.textContent = "Suche …";
    alleLaden().then(function (alle) {
      var muster = q ? TEI.muster(q, unscharf) : [];
      var gruppen = [], seitenZahl = 0, stellenZahl = 0;
      alle.forEach(function (eintrag) {
        if (best && eintrag.bestand.slug !== best) return;
        var hits = [];
        eintrag.daten.seiten.forEach(function (s) {
          if (jahrFilter) {
            if (s.jahr === null) return;
            if (!isNaN(von) && s.jahr < von) return;
            if (!isNaN(bis) && s.jahr > bis) return;
          }
          var bereiche = [];
          if (muster.length) {
            // alle Begriffe müssen vorkommen
            for (var i = 0; i < muster.length; i++) {
              var b = TEI.treffer(s.volltext, [muster[i]], unscharf);
              if (!b.length) return;
              bereiche = bereiche.concat(b);
            }
            bereiche.sort(function (x, y) { return x[0] - y[0]; });
          }
          hits.push({ seite: s, bereiche: bereiche });
          stellenZahl += bereiche.length;
        });
        if (hits.length) { gruppen.push({ eintrag: eintrag, hits: hits }); seitenZahl += hits.length; }
      });

      if (!seitenZahl) {
        status.textContent = "Keine Seite gefunden. Versuche eine Schreibvariante oder einen Wortteil mit Stern, z. B. „Elfenb*“.";
        ziel.innerHTML = "";
        return;
      }
      status.textContent = (q ? stellenZahl + (stellenZahl === 1 ? " Fundstelle" : " Fundstellen") + " auf " : "") +
        seitenZahl + (seitenZahl === 1 ? " Seite" : " Seiten") + " in " + gruppen.length + (gruppen.length === 1 ? " Bestand" : " Beständen") + ".";

      var h = "";
      var qParam = q ? "?q=" + encodeURIComponent(q) + (unscharf ? "" : "&unscharf=0") : "";
      gruppen.forEach(function (g) {
        var b = g.eintrag.bestand;
        h += '<section class="treffergruppe"><h2><a href="' + b.url + qParam + '">' + TEI.html(b.titel) + "</a></h2>" +
          '<p class="gruppenzahl">' + g.hits.length + (g.hits.length === 1 ? " Seite" : " Seiten") + "</p><ol class=\"trefferliste\">";
        g.hits.forEach(function (hit) {
          var s = hit.seite, text = s.volltext, stellen = [];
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
          var mehr = hit.bereiche.length > stellen.length ? '<span class="mehr">und ' + (hit.bereiche.length - stellen.length) + " weitere</span>" : "";
          h += '<li><a class="seitenlink" href="' + b.url + qParam + "#seite-" + (s.index + 1) + '">' +
            '<span class="sn">Seite ' + (s.index + 1) + "</span>" +
            (s.daten.length ? '<span class="sd">' + TEI.datum(s.daten[0]) + "</span>" : "") + "</a>" +
            '<div class="stellen">' + stellen.map(function (x) { return "<p>" + x + "</p>"; }).join("") + mehr + "</div></li>";
        });
        h += "</ol></section>";
      });
      ziel.innerHTML = h;
    }).catch(function (err) {
      status.textContent = err.message;
    });
  }

  form.addEventListener("submit", function (e) { e.preventDefault(); suchen(); });
  ["bestand", "unscharf"].forEach(function (id) { $(id).addEventListener("change", suchen); });
  ["von", "bis"].forEach(function (id) { $(id).addEventListener("change", suchen); });

  if (p.toString()) suchen();
  else {
    status.textContent = "Gib einen Suchbegriff ein. Die Texte werden beim ersten Suchen geladen.";
    alleLaden().then(function () { status.textContent = "Alle " + bestaende.length + " Bestände geladen. Gib einen Suchbegriff ein."; });
  }
})();
