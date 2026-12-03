/*
 * Citador — panel lateral.
 */
(function () {
  "use strict";

  var E = window.CitadorEngine, I = window.CitadorImport, S = window.CitadorStore,
      ST = window.CitadorStyles, W = window.CitadorWord, B = window.CitadorBib;

  var DEFAULT_CONFIG = {
    styleId: "vancouver",
    styleDef: null,
    intext: E.normalizeIntext({ mode: "number", enclose: "brackets", sup: false, compress: true, dash: "-", numSep: "," }),
    bib: { includeDOI: true, includePMID: false, includeURL: false },
    heading: "Referencias"
  };

  var SAMPLE = {
    s1: { id: "s1", type: "article-journal", title: "Low-dose quadruple combination for hypertension", author: [{ family: "Ruiz", given: "M." }, { family: "Ortega", given: "L." }], "container-title": "Revista Española de Cardiología", "container-title-short": "Rev Esp Cardiol", issued: { "date-parts": [[2021]] }, volume: "74", issue: "5", page: "400-410", DOI: "10.1016/j.rec.2021.01.001" },
    s2: { id: "s2", type: "article-journal", title: "Adherence to single-pill combinations in primary care", author: [{ family: "Chen", given: "Y." }, { family: "Patel", given: "S." }, { family: "Moreau", given: "A." }, { family: "Ito", given: "K." }, { family: "Novak", given: "P." }, { family: "Silva", given: "R." }, { family: "Okafor", given: "C." }], "container-title": "Hypertension", "container-title-short": "Hypertension", issued: { "date-parts": [[2019]] }, volume: "73", issue: "2", page: "321-329" },
    s3: { id: "s3", type: "article-journal", title: "Blood pressure targets revisited", author: [{ family: "Müller", given: "T." }], "container-title": "The Lancet", "container-title-short": "Lancet", issued: { "date-parts": [[2020]] }, volume: "395", page: "1501-1503" }
  };
  var SAMPLE_CITES = [{ cid: "x1", ids: ["s1"] }, { cid: "x2", ids: ["s2", "s3", "s1"] }];

  var adapter = null;
  var doc = { items: {}, cites: {}, config: null, library: null, bibliography: [], linked: true };
  var removedCites = {};   // citas quitadas del documento en esta sesión (por si se vuelven a pegar)
  var X = window.CitadorSrbId;
  var state = {
    view: "cite", q: "", sort: "recent", selected: [], currentCite: null,
    numbers: {}, inDoc: {}, citeScope: null, libScope: "doc", libQ: "", pubmed: null
  };

  // ---------------------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------------------
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
  function norm(s) { return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  function debounce(fn, ms) { var t; return function () { var a = arguments, self = this; clearTimeout(t); t = setTimeout(function () { fn.apply(self, a); }, ms); }; }
  function cfg() { return doc.config; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  var statusTimer;
  function status(msg, kind, sticky) {
    var el = $("status");
    el.textContent = msg || "";
    el.className = "status" + (msg ? " is-on" : "") + (kind ? " " + kind : "");
    clearTimeout(statusTimer);
    if (msg && !sticky) statusTimer = setTimeout(function () { el.className = "status"; }, kind === "error" ? 7000 : 3200);
  }

  function errMsg(e) {
    if (!e) return "Error desconocido.";
    if (e.status === 404) return "No encontrado.";
    if (/Failed to fetch|NetworkError|Load failed|TypeError/.test(String(e.message || e))) return "Sin conexión con el servidor. Comprueba Internet.";
    return e.message || String(e);
  }

  function cleanItem(it) {
    var c = {};
    Object.keys(it).forEach(function (k) { if (k.charAt(0) !== "_") c[k] = it[k]; });
    return c;
  }

  /** Todas las referencias conocidas (biblioteca personal + documento). */
  function allItems() {
    var lib = S.allItems(), out = {};
    Object.keys(doc.items).forEach(function (k) { out[k] = doc.items[k]; });
    Object.keys(lib).forEach(function (k) { out[k] = lib[k]; });
    return out;
  }
  function itemFor(key) { return S.getItem(key) || doc.items[key] || null; }

  function saveDoc() { S.writeDoc(doc); if (state.view === "library") renderUsage(); }

  /** Añade referencias a la biblioteca del documento. */
  function addToDoc(keys) {
    var n = 0;
    keys.forEach(function (k) {
      if (doc.items[k]) return;
      var it = itemFor(k);
      if (it) { doc.items[k] = cleanItem(it); doc.items[k].id = k; n++; }
    });
    if (n) saveDoc();
    return n;
  }

  function scopeItems(scope) {
    var all = allItems();
    if (scope === "doc") return doc.items;
    if (scope === "all") return all;
    if (scope && scope.indexOf("col:") === 0) {
      var col = S.collections().filter(function (c) { return "col:" + c.id === scope; })[0];
      var out = {};
      if (col) col.keys.forEach(function (k) { if (all[k]) out[k] = all[k]; });
      return out;
    }
    return all;
  }

  function scopeName(scope) {
    if (scope === "doc") return "este documento";
    if (scope === "all") return "toda mi biblioteca";
    var col = S.collections().filter(function (c) { return "col:" + c.id === scope; })[0];
    return col ? col.name : "";
  }

  function scopeOptions(withCounts) {
    var all = allItems();
    var html = "<option value='doc'>Este documento" + (withCounts ? " (" + Object.keys(doc.items).length + ")" : "") + "</option>" +
      "<option value='all'>Toda mi biblioteca" + (withCounts ? " (" + Object.keys(all).length + ")" : "") + "</option>";
    var cols = S.collections();
    if (cols.length) {
      html += "<optgroup label='Mis bibliotecas'>" + cols.map(function (c) {
        return "<option value='col:" + esc(c.id) + "'>" + esc(c.name) + (withCounts ? " (" + c.keys.length + ")" : "") + "</option>";
      }).join("") + "</optgroup>";
    }
    return html;
  }

  // presentación de una referencia en las listas
  function authorsShort(it) {
    var n = it.author || it.editor || [];
    if (!n.length) return "Sin autor";
    var names = n.slice(0, 3).map(function (a) { return a.literal || a.family || a.given || ""; });
    return names.join(", ") + (n.length > 3 ? " et al." : "");
  }
  function sourceLine(it) {
    var parts = [];
    var c = it["container-title-short"] || it["container-title"] || it.publisher || "";
    if (c) parts.push(c);
    var y = E.yearOf(it, "");
    if (y) parts.push(y);
    var vol = it.volume ? it.volume + (it.issue ? "(" + it.issue + ")" : "") : "";
    if (vol) parts.push(vol);
    return parts.join(". ");
  }
  // ---------------------------------------------------------------------------
  // Retracciones (srb.qc, lo deja el Buscador, la importación por PMID/DOI y «Volver a comprobar»)
  // ---------------------------------------------------------------------------
  function qcOfItem(it) { return (it && it.srb && it.srb.qc) || null; }
  /** Estado de una referencia: la comprobación más reciente entre la copia del documento y la de la biblioteca. */
  function qcFor(key, it) {
    var c = [qcOfItem(it), qcOfItem(doc.items[key]), qcOfItem(S.getItem(key))].filter(Boolean);
    if (!c.length) return {};
    var dated = c.filter(function (q) { return q.checkedAt; }).sort(function (a, b) { return String(b.checkedAt).localeCompare(String(a.checkedAt)); });
    if (dated.length) return dated[0];
    return c.filter(function (q) { return q.retracted || q.concern; })[0] || c[0];
  }
  function qcBadge(q, long) {
    if (!q) return "";
    if (q.retracted) return "<div class='qc qc-retracted'>⚠ Retractada" + (long && q.retractionNote ? ". " + esc(q.retractionNote) : "") + "</div>";
    if (q.concern) return "<div class='qc qc-concern'>⚠ Expresión de preocupación" + (long ? ". " + esc(q.concern) : "") + "</div>";
    return "";
  }
  function fmtDay(iso) {
    try { return new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" }); } catch (e) { return String(iso).slice(0, 10); }
  }

  /** Guarda el resultado de una comprobación en la copia del documento y en la de la biblioteca personal. */
  function applyQC(key, f, source) {
    var changed = false;
    if (doc.items[key]) { I.setQC(doc.items[key], f, source); changed = true; }
    var li = S.getItem(key);
    if (li) { var c = JSON.parse(JSON.stringify(li)); I.setQC(c, f, source); S.putItem(key, c); }
    return changed;
  }
  /** Al importar algo que ya estaba: se actualiza su aviso con lo que acaba de decir PubMed o Crossref. */
  function refreshQC(items, keys) {
    var touched = false;
    keys.forEach(function (k) {
      var have = itemFor(k); if (!have) return;
      var it = items.filter(function (x) {
        return (x.PMID && have.PMID && String(x.PMID) === String(have.PMID)) || (x.DOI && have.DOI && I.normalizeDOI(x.DOI) === I.normalizeDOI(have.DOI));
      })[0];
      var q = qcOfItem(it);
      if (q && q.checkedAt) { if (applyQC(k, { checked: true, retracted: !!q.retracted, retractionNote: q.retractionNote, concern: q.concern }, q.checkedWith)) touched = true; }
    });
    if (touched) saveDoc();
  }

  function idLine(it) {
    if (it.PMID) return "PMID " + it.PMID;
    if (it.DOI) return "doi " + it.DOI;
    return "";
  }

  // ---------------------------------------------------------------------------
  // Estilo actual
  // ---------------------------------------------------------------------------
  function currentStyle() {
    var c = cfg();
    if (c.styleDef) return B.completeStyle(c.styleDef);
    return ST.find(c.styleId) || ST.find("vancouver");
  }

  /** Ajusta el estilo a las citas del texto (autor-año: lista alfabética sin números). */
  function effectiveStyle() {
    var s = currentStyle();
    var c = cfg().intext;
    if (c.mode === "author-year") {
      s.options.order = "alphabetical";
      s.options.label = "";
      s.options.hanging = true;
    }
    return s;
  }

  function buildBibliography(items, ids) {
    var c = cfg();
    var style = effectiveStyle();
    var bib = B.makeBibliography(style, items, ids, {
      yearSuffix: c.intext.mode === "author-year",
      includeDOI: c.bib.includeDOI !== false, includePMID: !!c.bib.includePMID, includeURL: !!c.bib.includeURL
    });
    var textNumeric = c.intext.mode !== "author-year";
    var layout = E.bibliographyParagraphs(bib, textNumeric && !style.options.label);
    return { bib: bib, layout: layout, style: style };
  }

  // ---------------------------------------------------------------------------
  // Documento: actualizar citas y bibliografía
  // ---------------------------------------------------------------------------
  var refreshing = null, again = false;

  function refresh() {
    if (!adapter) return Promise.resolve();
    if (refreshing) { again = true; return refreshing; }
    refreshing = Promise.resolve().then(doRefresh).catch(function (e) {
      console.error(e);
      status("No se pudo actualizar el documento: " + errMsg(e), "error");
    }).then(function () {
      refreshing = null;
      if (again) { again = false; return refresh(); }
    });
    return refreshing;
  }

  function doRefresh() {
    return adapter.refresh(compute).then(function (res) {
      saveDoc();
      renderDocStat(res);
      renderCiteList();
      renderLibList();
      renderEditPanel();
      renderBibPreview();
      var pr = res && res.punct;
      if (pr && (pr.failed || pr.error)) {
        status("No pude mover la puntuación junto a " + plural(pr.failed || 1, "cita", "citas") +
          (pr.error ? " (Word: " + pr.error + ")" : "") + ". Las citas están bien; revisa el punto a mano.", "error", true);
      }
    });
  }

  function compute(docCites) {
    var c = cfg();
    var cites = docCites.map(function (d) {
      var data = doc.cites[d.cid];
      if (!data && removedCites[d.cid]) data = doc.cites[d.cid] = removedCites[d.cid];
      if (!data && d.tagIds && d.tagIds.length) data = doc.cites[d.cid] = { ids: d.tagIds.slice() };
      if (!data) data = { ids: [] };
      return { cid: d.cid, ids: data.ids || [], loc: data.loc || {}, narrative: !!data.narrative, text: d.text };
    });

    var items = {};
    cites.forEach(function (ct) {
      ct.ids.forEach(function (id) {
        var it = S.getItem(id) || doc.items[id];
        if (it) { items[id] = cleanItem(it); items[id].id = id; X.ensure(items[id]); doc.items[id] = items[id]; }
      });
    });

    var order = E.firstAppearanceOrder(cites, items);
    var built;
    try { built = buildBibliography(items, order); }
    catch (e) {
      console.error(e);
      status("El estilo de bibliografía dio un error: " + errMsg(e), "error");
      built = { bib: { order: order, entries: [], params: {}, suffix: {} }, layout: { layout: "plain", paragraphs: [], labelWidth: 0 } };
    }
    var noDate = (built.style && built.style.options.noDate) || "s.f.";
    var comp = E.computeCitations(cites, items, c.intext, built.bib.order, built.bib.suffix, noDate);
    state.numbers = comp.numbers;
    state.inDoc = {};
    order.forEach(function (id) { state.inDoc[id] = true; });
    var ooxml = E.wrapOoxml(E.bibliographyBodyXml(built.layout));

    var out = comp.citations.map(function (r, i) {
      var sig = JSON.stringify(r.runs);
      var data = doc.cites[r.cid];
      var force = !data || data.sig !== sig;
      if (data) {
        data.sig = sig;
        // para los verificadores: srb-id de cada referencia en el orden en que aparecen en la cita
        data.order = r.order.slice();
        data.srb = r.order.map(function (k) { return X.of(items[k]); });
        data.text = r.text;
        if (r.nums) data.nums = r.nums; else delete data.nums;
      }
      return { cid: r.cid, ids: cites[i].ids, runs: r.runs, text: r.text, force: force };
    });
    // solo quedan en los datos las citas que siguen en el documento
    var present = {};
    docCites.forEach(function (d) { present[d.cid] = true; });
    Object.keys(doc.cites).forEach(function (cid) {
      if (!present[cid]) { removedCites[cid] = doc.cites[cid]; delete doc.cites[cid]; }
    });
    var numbered = c.intext.mode !== "author-year";
    doc.bibliography = built.bib.order.map(function (k, i) {
      return { key: k, srb: X.of(items[k]), n: numbered ? i + 1 : null };
    });
    doc.linked = true;
    return {
      citations: out, bibOoxml: ooxml, bibLayout: built.layout, intext: c.intext,
      duplicate: function (cid) {
        var nc = S.newKey(5);
        doc.cites[nc] = JSON.parse(JSON.stringify(doc.cites[cid] || { ids: [] }));
        return nc;
      }
    };
  }

  function renderDocStat(res) {
    var nCites = res ? res.citations : 0;
    var nRefs = Object.keys(state.inDoc).length;
    $("docstat").textContent = nCites ? plural(nCites, "cita", "citas") + ", " + plural(nRefs, "referencia", "referencias") : "Sin citas";
  }

  // ---------------------------------------------------------------------------
  // Insertar citas
  // ---------------------------------------------------------------------------
  function insertSelected(keys, confirmed) {
    keys = (keys || state.selected).slice();
    if (!keys.length) return;
    var bad = confirmed ? [] : keys.filter(function (k) { var q = qcFor(k, itemFor(k)); return q.retracted; });
    if (bad.length) {
      confirmDlg(bad.length === 1 ? "Referencia retractada" : "Referencias retractadas",
        "<div class='qcwarn'>" + bad.map(function (k) {
          var it = itemFor(k) || {}, q = qcFor(k, it);
          return "<p><strong>" + esc(authorsShort(it)) + ".</strong> " + esc(it.title || "") + "</p><p class='small'>" + esc(q.retractionNote || "Marcada como retractada") + "</p>";
        }).join("") + "</div><p>Citar un artículo retractado solo tiene sentido si es para hablar de la retracción.</p>",
        "Citar de todos modos", true).then(function (ok) { if (ok) insertSelected(keys, true); });
      return;
    }
    addToDoc(keys);
    if (state.currentCite && doc.cites[state.currentCite]) { addToCite(state.currentCite, keys); return; }
    var cid = S.newKey(5);
    $("btnInsert").disabled = true;
    adapter.insertCitation(cid, keys, placeholderFor()).then(function (res) {
      if (res && res.mergeInto) { addToCite(res.mergeInto, keys); return; }
      doc.cites[cid] = { ids: keys };
      state.selected = [];
      saveDoc();
      return refresh().then(function () { status(keys.length > 1 ? "Cita con " + keys.length + " referencias insertada" : "Cita insertada", "ok"); });
    }).catch(function (e) { status(errMsg(e), "error"); }).then(updateActionBar);
  }

  function placeholderFor() {
    var c = cfg().intext;
    if (c.mode === "author-year") return "(…)";
    return c.enclose === "brackets" ? "[…]" : c.enclose === "parens" ? "(…)" : "…";
  }

  function addToCite(cid, keys) {
    var data = doc.cites[cid] || (doc.cites[cid] = { ids: [] });
    var added = 0;
    keys.forEach(function (k) { if (data.ids.indexOf(k) < 0) { data.ids.push(k); added++; } });
    state.selected = [];
    saveDoc();
    refresh().then(function () {
      status(added ? "Añadida a la cita seleccionada" : "Esa referencia ya estaba en la cita", added ? "ok" : "");
      updateActionBar();
    });
  }

  // ---------------------------------------------------------------------------
  // Lista de referencias (pestaña Citar)
  // ---------------------------------------------------------------------------
  function matches(it, q) {
    if (!q) return true;
    var hay = norm([authorsShort(it), (it.author || []).map(function (a) { return a.family || a.literal; }).join(" "),
      it.title, it["container-title"], it["container-title-short"], E.yearOf(it, ""), it.PMID, it.DOI].join(" "));
    return norm(q).split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; });
  }

  function sortedKeys(items, sort) {
    var keys = Object.keys(items);
    var by = {
      recent: function (a, b) { return (items[b]._added || 0) - (items[a]._added || 0); },
      author: function (a, b) { return norm(authorsShort(items[a])) < norm(authorsShort(items[b])) ? -1 : 1; },
      year: function (a, b) { return (E.yearOf(items[b], "0") + "").localeCompare(E.yearOf(items[a], "0") + ""); },
      doc: function (a, b) {
        var na = state.numbers[a] || 1e9, nb = state.numbers[b] || 1e9;
        return na !== nb ? na - nb : (items[b]._added || 0) - (items[a]._added || 0);
      }
    };
    return keys.sort(by[sort] || by.recent);
  }

  function refRow(key, it, opts) {
    var selIdx = state.selected.indexOf(key);
    var n = state.inDoc[key] ? state.numbers[key] : null;
    var c = cfg().intext;
    var docTag = n ? "<span class='indoc' title='Citada en el documento'>" + (c.mode === "author-year" ? "citada" : "nº " + n) + "</span>" : "";
    var actions = "";
    if (opts && opts.manage) {
      var a = ["<button class='linkbtn' data-act='edit' data-key='" + key + "'>Editar</button>"];
      if (state.libScope !== "doc" && !doc.items[key]) a.push("<button class='linkbtn' data-act='todoc' data-key='" + key + "'>Añadir al documento</button>");
      if (state.libScope === "doc") a.push(state.inDoc[key] ? "<span class='muted small'>citada</span>" : "<button class='linkbtn danger' data-act='undoc' data-key='" + key + "'>Quitar del documento</button>");
      else if (state.libScope.indexOf("col:") === 0) a.push("<button class='linkbtn danger' data-act='uncol' data-key='" + key + "'>Quitar de esta biblioteca</button>");
      else a.push("<button class='linkbtn danger' data-act='del' data-key='" + key + "'>Eliminar</button>");
      actions = "<div class='rowactions'>" + a.join("") + "</div>";
    }
    var q = qcFor(key, it);
    return "<li class='ref" + (selIdx >= 0 ? " is-sel" : "") + (q.retracted ? " is-retracted" : q.concern ? " is-concern" : "") + "' data-key='" + key + "' tabindex='0'>" +
      (opts && opts.manage ? "" : "<span class='pick' aria-hidden='true'>" + (selIdx >= 0 ? selIdx + 1 : "") + "</span>") +
      "<div class='refbody'>" +
      "<div class='ref-auth'>" + esc(authorsShort(it)) + docTag + "</div>" +
      "<div class='ref-title'>" + esc(it.title || "(sin título)") + "</div>" +
      "<div class='ref-src'>" + esc(sourceLine(it)) + (idLine(it) ? " <span class='muted'>" + esc(idLine(it)) + "</span>" : "") + "</div>" +
      qcBadge(q, !!(opts && opts.manage)) + actions + "</div></li>";
  }

  var MAX_ROWS = 150;

  function renderCiteScope() {
    var sel = $("citeScope");
    var v = state.citeScope;
    sel.innerHTML = scopeOptions(true);
    sel.value = v;
    if (sel.value !== v) { state.citeScope = "all"; sel.value = "all"; }
  }

  function renderCiteList() {
    renderCiteScope();
    var items = scopeItems(state.citeScope);
    var q = state.q;
    var idsMode = q && I.looksLikeIdentifiers(q);
    var keys = sortedKeys(items, state.sort).filter(function (k) { return idsMode ? false : matches(items[k], q); });
    var total = Object.keys(items).length;
    var html = keys.slice(0, MAX_ROWS).map(function (k) { return refRow(k, items[k]); }).join("");
    if (!total) {
      html = state.citeScope === "doc"
        ? "<li class='empty'><strong>Este documento aún no tiene referencias.</strong><br>Pega arriba un PMID o un DOI y pulsa Intro, o elige «Toda mi biblioteca» para citar algo que ya tengas.</li>"
        : "<li class='empty'><strong>No hay referencias aquí.</strong><br>Pega arriba un PMID o un DOI y pulsa Intro, o importa un archivo desde la pestaña Biblioteca.</li>";
    } else if (!keys.length && !idsMode) {
      html = "<li class='empty'>Nada en " + esc(scopeName(state.citeScope)) + " coincide con «" + esc(q) + "».</li>";
    }
    $("citeList").innerHTML = html;
    $("listCount").textContent = idsMode ? "" : (keys.length > MAX_ROWS ? "Mostrando " + MAX_ROWS + " de " + keys.length : plural(keys.length, "referencia", "referencias"));
    renderQuick(idsMode);
    updateActionBar();
  }

  function renderQuick(idsMode) {
    var q = state.q.trim();
    var el = $("quick");
    if (!q) { el.innerHTML = ""; return; }
    if (idsMode) {
      var ids = I.parseIdentifiers(q);
      var n = ids.pmids.length + ids.dois.length;
      el.innerHTML = "<button class='quickbtn primary-soft' id='qImportCite'>Importar y citar " + (n === 1 ? "esta referencia" : "estas " + n + " referencias") + "</button>" +
        "<button class='linkbtn' id='qImport'>Solo añadir</button>";
      $("qImportCite").onclick = function () { importIds(q, true); };
      $("qImport").onclick = function () { importIds(q, false); };
    } else {
      el.innerHTML = "<button class='linkbtn' id='qPubmed'>Buscar «" + esc(q.length > 40 ? q.slice(0, 40) + "…" : q) + "» en PubMed</button>";
      $("qPubmed").onclick = function () { pubmedSearch(q); };
    }
  }

  function updateActionBar() {
    var n = state.selected.length;
    var btn = $("btnInsert");
    var inCite = state.currentCite && doc.cites[state.currentCite];
    btn.disabled = n === 0;
    btn.textContent = inCite ? "Añadir a la cita" : (n > 1 ? "Insertar cita (" + n + ")" : "Insertar cita");
    if (n) $("selInfo").innerHTML = (n === 1 ? "1 seleccionada" : n + " seleccionadas") + " <button class='linkbtn' id='clearSel'>Quitar</button>";
    else $("selInfo").textContent = "Elige una o varias referencias";
    var cs = $("clearSel");
    if (cs) cs.onclick = function () { state.selected = []; markSelection(); };
  }

  function toggleSelect(key) {
    var i = state.selected.indexOf(key);
    if (i >= 0) state.selected.splice(i, 1); else state.selected.push(key);
    markSelection();
  }

  function markSelection() {
    Array.prototype.forEach.call($("citeList").querySelectorAll("li.ref"), function (li) {
      var idx = state.selected.indexOf(li.getAttribute("data-key"));
      li.classList.toggle("is-sel", idx >= 0);
      var pk = li.querySelector(".pick");
      if (pk) pk.textContent = idx >= 0 ? idx + 1 : "";
    });
    updateActionBar();
  }

  // ---------------------------------------------------------------------------
  // Importación
  // ---------------------------------------------------------------------------
  /** Tras importar: al documento (si procede) y a la biblioteca con nombre activa. */
  function placeImported(keys, scope) {
    if ($("impToDoc").checked || scope === "doc") addToDoc(keys);
    if (scope && scope.indexOf("col:") === 0) S.addToCollection(scope.slice(4), keys);
  }

  function importIds(text, thenCite) {
    var ids = I.parseIdentifiers(text);
    var n = ids.pmids.length + ids.dois.length;
    if (!n) { status("No he encontrado ningún PMID ni DOI en el texto.", "error"); return Promise.resolve(); }
    status(n === 1 ? "Buscando la referencia…" : "Buscando " + n + " referencias…", "", true);
    var scope = state.view === "library" ? state.libScope : state.citeScope;
    return I.fetchIdentifiers(text).then(function (r) {
      var res = S.addItems(r.items, doc.items);
      placeImported(res.keys, scope);
      var msg = [];
      if (res.added) msg.push(plural(res.added, "referencia añadida", "referencias añadidas"));
      if (res.existing) msg.push(res.existing === 1 ? "1 ya estaba en tu biblioteca" : res.existing + " ya estaban en tu biblioteca");
      if (r.missing.length) msg.push("no encontrado: " + r.missing.join(", "));
      var nRet = r.items.filter(function (it) { var q = qcOfItem(it); return q && q.retracted; }).length;
      var nEoc = r.items.filter(function (it) { var q = qcOfItem(it); return q && !q.retracted && q.concern; }).length;
      if (res.existing) refreshQC(r.items, res.keys);
      if (nRet) msg.unshift("⚠ " + (nRet === 1 ? "1 retractada" : nRet + " retractadas"));
      if (nEoc) msg.unshift("⚠ " + (nEoc === 1 ? "1 con expresión de preocupación" : nEoc + " con expresión de preocupación"));
      status(msg.join("; ") || "Sin resultados", r.missing.length || nRet || nEoc ? "error" : "ok", !!(nRet || nEoc));
      if (thenCite && res.keys.length) {
        state.q = ""; $("q").value = "";
        state.selected = res.keys;
        renderCiteList();
        insertSelected(res.keys);
      } else if (res.keys.length) {
        state.selected = state.selected.concat(res.keys.filter(function (k) { return state.selected.indexOf(k) < 0; }));
        if (state.view === "cite") { state.q = ""; $("q").value = ""; }
        $("idsBox").value = "";
      }
      renderCiteList(); renderLibList();
    }).catch(function (e) { status("No se pudo importar: " + errMsg(e), "error"); });
  }

  function pubmedSearch(term) {
    var box = $("pubmed");
    box.hidden = false;
    box.innerHTML = "<div class='pm-head'><span>PubMed</span><button class='linkbtn' id='pmClose'>Cerrar</button></div><p class='muted pad'>Buscando…</p>";
    $("pmClose").onclick = closePubmed;
    I.searchPubmed(term, 20).then(function (r) {
      state.pubmed = r.items;
      var html = "<div class='pm-head'><span>PubMed: " + r.count.toLocaleString("es-ES") + " resultados" + (r.count > 20 ? " (los 20 más relevantes)" : "") + "</span><button class='linkbtn' id='pmClose'>Cerrar</button></div>";
      html += "<ul class='reflist pm'>" + r.items.map(function (it, i) {
        return "<li class='ref'><div class='refbody'><div class='ref-auth'>" + esc(authorsShort(it)) + "</div><div class='ref-title'>" + esc(it.title) +
          "</div><div class='ref-src'>" + esc(sourceLine(it)) + " <span class='muted'>PMID " + esc(it.PMID) + "</span></div>" + qcBadge(qcOfItem(it), true) +
          "<div class='rowactions'><button class='linkbtn strong' data-pm='" + i + "' data-act='cite'>Citar</button><button class='linkbtn' data-pm='" + i + "' data-act='add'>Añadir</button></div></div></li>";
      }).join("") + "</ul>";
      if (!r.items.length) html += "<p class='muted pad'>Sin resultados. Prueba con otras palabras.</p>";
      box.innerHTML = html;
      $("pmClose").onclick = closePubmed;
    }).catch(function (e) {
      box.innerHTML = "<div class='pm-head'><span>PubMed</span><button class='linkbtn' id='pmClose'>Cerrar</button></div><p class='pad error'>" + esc(errMsg(e)) + "</p>";
      $("pmClose").onclick = closePubmed;
    });
  }

  function closePubmed() { $("pubmed").hidden = true; $("pubmed").innerHTML = ""; state.pubmed = null; }

  function readFile(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = function () { rej(fr.error); };
      fr.readAsText(file);
    });
  }

  /** Archivo .citador: biblioteca con nombre compartida por otro usuario. */
  function parseCitadorLibrary(text) {
    try {
      var j = JSON.parse(text);
      if (j && j.format === "citador-library" && Array.isArray(j.items)) return j;
    } catch (e) { /* no es JSON */ }
    return null;
  }

  function importFiles(files) {
    var total = { added: 0, existing: 0 }, errors = [], named = [];
    var scope = state.libScope;
    status("Leyendo archivos…", "", true);
    return Array.prototype.reduce.call(files, function (p, f) {
      return p.then(function () {
        return readFile(f).then(function (text) {
          var lib = parseCitadorLibrary(text);
          if (lib) {
            var r0, extra = null;
            var refs = lib.items.filter(function (it) { return it && it.srb && it.srb.source && it.srb.source.manuscriptRef; });
            if (refs.length) {
              // biblioteca del buscador: se guarda el número que tenía cada referencia en el manuscrito
              r0 = { keys: [], added: 0, existing: 0 };
              var nums = {};
              lib.items.forEach(function (it) {
                var r1 = S.addItems([it], doc.items);
                r0.added += r1.added; r0.existing += r1.existing;
                var k = r1.keys[0];
                if (!k) return;
                if (r0.keys.indexOf(k) < 0) r0.keys.push(k);
                var n = it.srb && it.srb.source && parseInt(it.srb.source.manuscriptRef, 10);
                if (n) nums[k] = n;
              });
              extra = { manuscript: { tool: "buscador", refs: nums, imported: new Date().toISOString() } };
            } else r0 = S.addItems(lib.items, doc.items);
            var col = S.createCollection(lib.name || f.name.replace(/\.[^.]+$/, ""), r0.keys, extra);
            named.push(col.name);
            total.added += r0.added; total.existing += r0.existing;
            placeImported(r0.keys, scope);
            return null;
          }
          var parsed = I.parseFile(text, f.name);
          if (parsed.format === "ids") return I.fetchIdentifiers(text).then(function (r) { return r.items; });
          return parsed.items;
        }).then(function (items) {
          if (!items) return;
          var r = S.addItems(items, doc.items);
          total.added += r.added; total.existing += r.existing;
          placeImported(r.keys, scope);
        }).catch(function (e) { errors.push(f.name + ": " + errMsg(e)); });
      });
    }, Promise.resolve()).then(function () {
      var msg = plural(total.added, "referencia importada", "referencias importadas");
      if (total.existing) msg += " (" + total.existing + " ya estaban)";
      if (named.length) msg += ". Biblioteca creada: " + named.join(", ");
      if (errors.length) msg += ". " + errors.join(" ");
      status(msg, errors.length ? "error" : "ok");
      renderLibScope(); renderCiteList(); renderLibList();
    });
  }

  // ---------------------------------------------------------------------------
  // Biblioteca
  // ---------------------------------------------------------------------------
  function renderLibScope() {
    var sel = $("libScope");
    var v = state.libScope;
    sel.innerHTML = scopeOptions(true);
    sel.value = v;
    if (sel.value !== v) { state.libScope = "doc"; sel.value = "doc"; }
    var isCol = state.libScope.indexOf("col:") === 0;
    var acts = [];
    if (state.libScope === "doc") acts.push("<button class='linkbtn' id='laSaveCol'>Guardar como biblioteca con nombre…</button>");
    if (state.libScope === "all") acts.push("<button class='linkbtn' id='laNewCol'>Nueva biblioteca con nombre…</button>");
    if (isCol) {
      acts.push("<button class='linkbtn' id='laColToDoc'>Añadir todas al documento</button>");
      acts.push("<button class='linkbtn' id='laRename'>Cambiar nombre</button>");
      acts.push("<button class='linkbtn danger' id='laDelCol'>Borrar esta biblioteca</button>");
    }
    $("libActions").innerHTML = acts.join("");
    if ($("laSaveCol")) $("laSaveCol").onclick = function () {
      askText("Guardar como biblioteca con nombre", "Nombre", "").then(function (name) {
        if (!name) return;
        var c = S.createCollection(name, Object.keys(doc.items));
        S.addItems(Object.keys(doc.items).map(function (k) { return doc.items[k]; }), doc.items);
        state.libScope = "col:" + c.id;
        renderLibScope(); renderLibList(); renderCiteScope();
        status("Biblioteca «" + name + "» guardada", "ok");
      });
    };
    if ($("laNewCol")) $("laNewCol").onclick = function () {
      askText("Nueva biblioteca con nombre", "Nombre", "").then(function (name) {
        if (!name) return;
        var c = S.createCollection(name, []);
        state.libScope = "col:" + c.id;
        renderLibScope(); renderLibList(); renderCiteScope();
      });
    };
    if ($("laColToDoc")) $("laColToDoc").onclick = function () {
      var n = addToDoc(Object.keys(scopeItems(state.libScope)));
      status(n ? plural(n, "referencia añadida", "referencias añadidas") + " al documento" : "Ya estaban todas en el documento", "ok");
      renderLibScope(); renderCiteList();
    };
    if ($("laRename")) $("laRename").onclick = function () {
      var id = state.libScope.slice(4);
      askText("Cambiar nombre", "Nombre", scopeName(state.libScope)).then(function (name) {
        if (!name) return;
        S.renameCollection(id, name); renderLibScope(); renderCiteScope();
      });
    };
    if ($("laDelCol")) $("laDelCol").onclick = function () {
      var id = state.libScope.slice(4);
      confirmDlg("Borrar biblioteca", "<p>Se borra la biblioteca «" + esc(scopeName(state.libScope)) + "». Las referencias siguen en tu biblioteca general.</p>", "Borrar", true).then(function (ok) {
        if (!ok) return;
        S.deleteCollection(id); state.libScope = "all"; renderLibScope(); renderLibList(); renderCiteScope();
      });
    };
  }

  /** Espacio de la biblioteca personal (navegador) y de la del documento (.docx). */
  var usageTimer = null;
  function renderUsage() {
    clearTimeout(usageTimer);
    usageTimer = setTimeout(function () {
      if (!window.CitadorUsage || !$("usageBox") || state.view !== "library") return;
      window.CitadorUsage.render($("usageBox"), { S: S, doc: doc, onExport: function () { state.libScope = "all"; renderLibList(); exportScope(); } });
    }, 60);
  }

  function renderLibList() {
    renderUsage();
    renderQCBox();
    renderLibScope();
    var items = scopeItems(state.libScope);
    var keys = sortedKeys(items, "recent").filter(function (k) { return matches(items[k], state.libQ); });
    if (state.libScope === "doc") keys.sort(function (a, b) { return (state.numbers[a] || 1e9) - (state.numbers[b] || 1e9); });
    var html = keys.slice(0, MAX_ROWS).map(function (k) { return refRow(k, items[k], { manage: true }); }).join("");
    if (!keys.length) html = "<li class='empty'>" + (state.libScope === "doc" ? "Este documento aún no tiene referencias. Lo que importes aquí quedará guardado dentro del documento." : "No hay referencias que mostrar.") + "</li>";
    if (keys.length > MAX_ROWS) html += "<li class='empty'>Y " + (keys.length - MAX_ROWS) + " más. Usa el filtro para encontrarlas.</li>";
    $("libList").innerHTML = html;
  }

  function deleteItem(key) {
    var it = itemFor(key);
    var cited = !!state.inDoc[key];
    confirmDlg("Eliminar referencia",
      "<p>" + esc(authorsShort(it)) + ". <em>" + esc(it.title) + "</em></p>" +
      (cited ? "<p class='warn'>Está citada en este documento: se quita de tu biblioteca, pero el documento conserva sus datos.</p>" : ""),
      "Eliminar", true).then(function (ok) {
        if (!ok) return;
        S.deleteItem(key);
        state.selected = state.selected.filter(function (k) { return k !== key; });
        renderLibList(); renderCiteList();
        status("Referencia eliminada", "ok");
      });
  }

  function download(name, text, type) {
    var url = URL.createObjectURL(new Blob([text], { type: type }));
    return url;
  }

  function exportScope() {
    var items = scopeItems(state.libScope);
    var list = Object.keys(items).map(function (k) { var c = cleanItem(items[k]); c.id = k; return c; });
    if (!list.length) { status("No hay referencias para exportar.", "error"); return; }
    var name = state.libScope === "doc" ? (cfg().libName || "Referencias del documento") : (state.libScope === "all" ? "Mi biblioteca" : scopeName(state.libScope));
    var fileBase = norm(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "biblioteca";
    showDlg("Exportar " + plural(list.length, "referencia", "referencias"),
      "<p class='hint'>El archivo <strong>.citador</strong> conserva el nombre y lo abre cualquier usuario de Citador desde <em>Biblioteca → Desde archivo</em>. RIS sirve para EndNote, Zotero o Mendeley.</p>" +
      "<div class='exportfmt'><label class='check'><input type='radio' name='xf' value='citador' checked> Biblioteca de Citador (.citador)</label>" +
      "<label class='check'><input type='radio' name='xf' value='ris'> RIS</label><label class='check'><input type='radio' name='xf' value='json'> CSL-JSON</label></div>",
      [{ label: "Descargar", cls: "primary", fn: function () {
        var f = document.querySelector("input[name=xf]:checked").value;
        var text, fname, type;
        if (f === "citador") { text = JSON.stringify({ format: "citador-library", version: 1, name: name, exported: new Date().toISOString(), items: list }, null, 1); fname = fileBase + ".citador"; type = "application/json"; }
        else if (f === "ris") { text = I.toRIS(list); fname = fileBase + ".ris"; type = "application/x-research-info-systems"; }
        else { text = I.toCSLJSON(list); fname = fileBase + ".json"; type = "application/json"; }
        var a = document.createElement("a");
        a.href = download(fname, text, type); a.download = fname;
        document.body.appendChild(a); a.click(); a.remove();
        status("Archivo preparado: " + fname, "ok");
      } }]);
  }

  // ---------------------------------------------------------------------------
  // Formulario de referencia
  // ---------------------------------------------------------------------------
  var editingKey = null;

  function namesToText(list) {
    return (list || []).map(function (n) { return n.literal ? n.literal : (n.family || "") + (n.given ? ", " + n.given : ""); }).join("\n");
  }
  function textToNames(t) {
    return String(t || "").split(/\n+/).map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
      if (l.indexOf(",") < 0 && /\s(of|for|and|de|del|y)\s|group|society|organi|committee|grupo|sociedad|ministerio/i.test(l)) return { literal: l };
      return I.parseName(l);
    }).filter(Boolean);
  }

  function openItemForm(key) {
    editingKey = key || null;
    var it = key ? itemFor(key) : { type: "article-journal" };
    var f = $("itemForm");
    $("itemTitle").textContent = key ? "Editar referencia" : "Nueva referencia";
    f.type.value = it.type || "article-journal";
    if (!f.type.value) f.type.value = "article-journal";
    f.authors.value = namesToText(it.author);
    f.editors.value = namesToText(it.editor);
    f.title.value = it.title || "";
    f.container.value = it["container-title"] || "";
    f.containerShort.value = it["container-title-short"] || "";
    f.year.value = E.yearOf(it, "");
    f.volume.value = it.volume || ""; f.issue.value = it.issue || ""; f.page.value = it.page || "";
    f.edition.value = it.edition || ""; f.publisher.value = it.publisher || ""; f.place.value = it["publisher-place"] || "";
    f.DOI.value = it.DOI || ""; f.PMID.value = it.PMID || ""; f.URL.value = it.URL || "";
    var acc = it.accessed && it.accessed["date-parts"] && it.accessed["date-parts"][0];
    f.accessed.value = acc && acc.length === 3 ? acc[0] + "-" + ("0" + acc[1]).slice(-2) + "-" + ("0" + acc[2]).slice(-2) : "";
    var sid = key ? X.of(it) : "";
    $("itemSrbId").textContent = sid ? "ID " + sid + (it.srb && it.srb.idOrigin === "import" ? " (importado)" : "") : "";
    syncFormType();
    $("itemModal").hidden = false;
    setTimeout(function () { f.title.focus(); }, 30);
  }

  function syncFormType() {
    var f = $("itemForm"), t = f.type.value;
    Array.prototype.forEach.call(f.querySelectorAll("[data-for]"), function (el) {
      el.hidden = el.getAttribute("data-for").split(" ").indexOf(t) < 0;
    });
    var lbl = { "article-journal": "Revista", chapter: "Título del libro", webpage: "Nombre del sitio web", "paper-conference": "Congreso / actas", article: "Repositorio (p. ej. medRxiv)" };
    f.querySelector(".lbl-cont").textContent = lbl[t] || "Revista";
  }

  function submitItemForm(ev) {
    ev.preventDefault();
    var f = $("itemForm");
    var base = editingKey ? JSON.parse(JSON.stringify(itemFor(editingKey))) : {};
    var it = { type: f.type.value };
    if (base._added) it._added = base._added;
    var au = textToNames(f.authors.value); if (au.length) it.author = au;
    var ed = textToNames(f.editors.value); if (ed.length && (it.type === "chapter" || it.type === "book")) it.editor = ed;
    it.title = f.title.value.trim();
    function set(k, v) { v = String(v || "").trim(); if (v) it[k] = v; }
    set("container-title", f.container.value);
    if (it.type === "article-journal") set("container-title-short", f.containerShort.value);
    var y = f.year.value.trim();
    if (y) it.issued = /^\d{4}$/.test(y) ? { "date-parts": [[parseInt(y, 10)]] } : (I.parseDate(y) || { literal: y });
    if (base.issued && base.issued["date-parts"] && String(base.issued["date-parts"][0][0]) === y) it.issued = base.issued;
    set("volume", f.volume.value); set("issue", f.issue.value); set("page", f.page.value);
    set("edition", f.edition.value); set("publisher", f.publisher.value); set("publisher-place", f.place.value);
    set("DOI", I.normalizeDOI(f.DOI.value) || f.DOI.value); set("PMID", f.PMID.value); set("URL", f.URL.value);
    if (f.accessed.value) it.accessed = I.parseDate(f.accessed.value);
    ["abstract", "ISSN", "ISBN", "PMCID", "language", "genre", "srb", "note", "event-title", "event-place", "event-date", "keyword", "number", "collection-title"].forEach(function (k) { if (base[k]) it[k] = base[k]; });
    if (!it.title) { f.title.focus(); return; }
    if (editingKey) {
      S.putItem(editingKey, it);
      if (doc.items[editingKey]) { doc.items[editingKey] = cleanItem(S.getItem(editingKey)); saveDoc(); }
      status("Referencia guardada", "ok");
      if (state.inDoc[editingKey]) refresh();
    } else {
      var r = S.addItems([it], doc.items);
      placeImported(r.keys, state.view === "library" ? state.libScope : state.citeScope);
      status(r.added ? "Referencia añadida" : "Ya existía una referencia igual en tu biblioteca", r.added ? "ok" : "");
      if (r.keys[0] && state.selected.indexOf(r.keys[0]) < 0) state.selected.push(r.keys[0]);
    }
    $("itemModal").hidden = true;
    renderLibList(); renderCiteList();
  }

  // ---------------------------------------------------------------------------
  // Cita seleccionada en el documento
  // ---------------------------------------------------------------------------
  var checkSelection = debounce(function () {
    if (!adapter) return;
    adapter.getSelectedCitation().then(function (cid) {
      if (cid !== state.currentCite) {
        state.currentCite = cid;
        renderEditPanel();
        updateActionBar();
      }
    }).catch(function () { /* nada */ });
  }, 200);

  function renderEditPanel() {
    var cid = state.currentCite;
    var data = cid && doc.cites[cid];
    var box = $("editCite");
    if (!data) { box.hidden = true; return; }
    box.hidden = false;
    var items = allItems();
    var preview = E.computeCitations([{ cid: cid, ids: data.ids, loc: data.loc, narrative: data.narrative }],
      buildItemsFor(data.ids), cfg().intext, orderFromNumbers(), {}, "s.f.").citations[0];
    $("editPreview").innerHTML = preview.runs.map(function (r) { return r.sup ? "<sup>" + esc(r.t) + "</sup>" : esc(r.t); }).join("");
    $("editList").innerHTML = data.ids.map(function (k) {
      var it = items[k];
      var lab = it ? esc(E.authorLabel(it, E.normalizeIntext(cfg().intext)) + ", " + E.yearOf(it, "s.f.")) : "<span class='error'>referencia desconocida</span>";
      var q = it ? qcFor(k, it) : {};
      if (q.retracted) lab = "<span class='qc-inline qc-retracted' title='" + esc(q.retractionNote || "Retractada") + "'>⚠ Retractada</span> " + lab;
      else if (q.concern) lab = "<span class='qc-inline qc-concern' title='" + esc(q.concern) + "'>⚠</span> " + lab;
      var num = state.numbers[k] && cfg().intext.mode !== "author-year" ? "<span class='num'>" + state.numbers[k] + "</span>" : "";
      return "<li data-key='" + k + "'>" + num + "<span class='who' title='" + esc(it ? it.title : "") + "'>" + lab + "</span>" +
        "<input class='loc' data-key='" + k + "' placeholder='p. 12' value='" + esc((data.loc || {})[k] || "") + "' aria-label='Página o localizador'>" +
        "<button class='x' data-key='" + k + "' title='Quitar de la cita' aria-label='Quitar de la cita'>×</button></li>";
    }).join("");
    $("editNarrative").checked = !!data.narrative;
  }

  function buildItemsFor(ids) {
    var out = {};
    ids.forEach(function (k) { var it = itemFor(k); if (it) out[k] = it; });
    return out;
  }

  function orderFromNumbers() {
    return Object.keys(state.numbers).sort(function (a, b) { return state.numbers[a] - state.numbers[b]; });
  }

  // ---------------------------------------------------------------------------
  // Formato: citas en el texto
  // ---------------------------------------------------------------------------
  function runsHtml(runs) {
    return runs.map(function (x) {
      var t = esc(x.t);
      if (x.i) t = "<i>" + t + "</i>"; if (x.b) t = "<b>" + t + "</b>"; if (x.sup) t = "<sup>" + t + "</sup>";
      return t;
    }).join("");
  }

  /** Fragmentos de texto + cita con la puntuación colocada según la configuración. */
  function withPunct(before, runs, after, c) {
    var r = E.punctuate(before, after, c);
    var b = r ? r.before : before, a = r ? r.after : after;
    if (!r && !(runs.length === 1 && runs[0].sup) && b && !/\s$/.test(b)) b += " ";
    return esc(b) + "<mark>" + runsHtml(runs) + "</mark>" + esc(a);
  }

  function renderPresets() {
    var cur = E.normalizeIntext(cfg().intext);
    var current = E.matchPreset(cur);
    $("presets").innerHTML = E.PRESETS.map(function (p) {
      var c = E.normalizeIntext(Object.assign({}, cur, p.cfg));
      var r = E.computeCitations([{ cid: "p", ids: ["s3"] }], SAMPLE, c, ["s3"], {}).citations[0];
      var shown = c.mode === "number" ? withPunct("…dolor", r.runs, ".", c) : runsHtml(r.runs);
      return "<button class='preset" + (current === p.id ? " is-on" : "") + "' data-preset='" + p.id + "' aria-pressed='" + (current === p.id) + "'>" +
        "<span class='glyph'>" + shown + "</span><span class='plabel'>" + esc(p.label) + "</span></button>";
    }).join("");
  }

  function renderSample() {
    var c = cfg().intext;
    var r = E.computeCitations(SAMPLE_CITES, SAMPLE, c, c.mode === "author-year" ? null : ["s1", "s2", "s3"], {}, "s.f.");
    var a = r.citations[0].runs, b = r.citations[1].runs;
    var p1 = E.punctuate("La combinación cuádruple a dosis bajas redujo la presión arterial", ", y mejoró la adherencia frente a la monoterapia", c);
    var t1b = p1 ? p1.before : "La combinación cuádruple a dosis bajas redujo la presión arterial";
    var t1a = p1 ? p1.after : ", y mejoró la adherencia frente a la monoterapia";
    var html1 = (function () {
      var b0 = t1b;
      if (!p1 && !(a.length === 1 && a[0].sup)) b0 += " ";
      return esc(b0) + "<mark>" + runsHtml(a) + "</mark>";
    })();
    $("sample").innerHTML = html1 + withPunct(t1a, b, ".", c);
  }

  function renderFine() {
    var c = E.normalizeIntext(cfg().intext);
    $("fMode").value = c.mode; $("fEnclose").value = c.enclose; $("fNumSep").value = c.numSep; $("fDash").value = c.dash;
    $("fAyInner").value = c.ayInner; $("fMultiSep").value = c.multiSep; $("fEtAlMin").value = String(c.etAlMin);
    $("fEtAl").value = c.etAl; $("fAnd").value = c.and; $("fSup").checked = !!c.sup; $("fCompress").checked = !!c.compress;
    $("fAuto").checked = !!c.autoFromStyle;
    var isNum = c.mode !== "author-year";
    Array.prototype.forEach.call(document.querySelectorAll(".numopt"), function (el) { el.hidden = !isNum; });
    Array.prototype.forEach.call(document.querySelectorAll(".ayopt"), function (el) { el.hidden = isNum; });
  }

  function renderMixWarn() {
    var c = cfg().intext, s = currentStyle(), w = $("mixWarn");
    var msg = "";
    if (c.mode === "author-year" && s.options.order === "appearance") msg = "Con citas autor-año la bibliografía se ordena alfabéticamente y sin números.";
    else if (c.mode !== "author-year" && s.options.order === "alphabetical") msg = "Este estilo ordena la bibliografía alfabéticamente: Citador la numerará en ese orden para que coincida con tus citas.";
    w.hidden = !msg; w.textContent = msg;
  }

  function setIntext(patch) {
    cfg().intext = E.normalizeIntext(Object.assign({}, cfg().intext, patch));
    S.setPref("lastConfig", cfg());
    saveDoc();
    renderSample(); renderPresets(); renderFine(); renderMixWarn(); renderBibPreview();
    renderEditPanel();
    refreshSoon();
  }

  var refreshSoon = debounce(function () { refresh().then(function () { status("Documento actualizado", "ok"); }); }, 350);

  // ---------------------------------------------------------------------------
  // Formato: estilos de bibliografía
  // ---------------------------------------------------------------------------
  function styleSummary(s) {
    var o = s.options || {};
    var bits = [o.order === "alphabetical" ? "alfabético" : "numérico"];
    if (s.createdFrom === "examples") bits.push("creado con ejemplos");
    return bits.join(", ");
  }

  function renderStyles() {
    var cur = currentStyle();
    var c = cfg();
    function row(s, extra) {
      var on = c.styleId === s.id;
      return "<li><button class='stylerow" + (on ? " is-on" : "") + "' data-style='" + esc(s.id) + "' aria-pressed='" + on + "'>" +
        "<span class='sname'>" + esc(s.name) + "</span><span class='muted'>" + esc(extra || styleSummary(s)) + "</span></button></li>";
    }
    var mine = ST.userStyles();
    var html = "<li class='grouplbl'>Incluidos</li>" + ST.builtins().map(function (s) { return row(s); }).join("");
    html += "<li class='grouplbl'>Mis estilos</li>" + (mine.length ? mine.map(function (s) { return row(s); }).join("") : "<li class='muted small pad0'>Aún no has creado ninguno.</li>");
    if (c.styleDef && !ST.find(c.styleDef.id)) {
      html += "<li class='grouplbl'>De este documento</li>" + row(B.completeStyle(c.styleDef), "viene con el documento") +
        "<li><button class='linkbtn' id='saveDocStyle'>Guardar en mis estilos</button></li>";
    }
    $("styleList").innerHTML = html;
    if ($("saveDocStyle")) $("saveDocStyle").onclick = function () {
      var s = ST.save(Object.assign({}, c.styleDef, { id: c.styleDef.id }));
      applyStyle(s, true);
      status("Estilo guardado en tus estilos", "ok");
    };
    $("styleEdit").textContent = cur.builtin ? "Copiar y editar" : "Editar";
    $("styleDel").hidden = !ST.isMine(cur.id);
  }

  /** Aplica un estilo al documento; el estilo completo viaja dentro del documento. */
  function applyStyle(style, silent) {
    var c = cfg();
    c.styleId = style.id;
    c.styleDef = style.builtin ? null : B.clone(style);
    if (c.intext.autoFromStyle && style.citation && style.citation.mode) {
      c.intext = E.normalizeIntext(Object.assign({}, c.intext, style.citation));
    }
    S.setPref("lastConfig", c);
    saveDoc();
    renderFormat();
    return refresh().then(function () { if (!silent) status("Estilo aplicado: " + style.name, "ok"); });
  }

  function renderFormat() {
    renderSample(); renderPresets(); renderFine(); renderStyles(); renderMixWarn();
    $("bDOI").checked = cfg().bib.includeDOI !== false;
    $("bPMID").checked = !!cfg().bib.includePMID;
    $("bURL").checked = !!cfg().bib.includeURL;
    renderBibPreview();
  }

  function renderBibPreview() {
    if (state.view !== "format") return;
    var docIds = orderFromNumbers().slice(0, 3);
    var items = docIds.length ? buildItemsFor(docIds) : SAMPLE;
    var ids = docIds.length ? docIds : ["s1", "s2", "s3"];
    var el = $("bibPreview");
    try {
      var built = buildBibliography(items, ids);
      var lay = built.layout;
      el.innerHTML = "<div class='pv-label'>" + (docIds.length ? "Vista previa con tus referencias" : "Vista previa") + "</div>" +
        lay.paragraphs.map(function (p) {
          return "<p class='pv " + lay.layout + "'>" + (lay.layout === "label" ? "<span class='n'>" + esc(p.label) + "</span>" : "") +
            "<span>" + runsHtml(p.body) + "</span></p>";
        }).join("");
    } catch (e) {
      el.innerHTML = "<p class='error'>El estilo tiene un error: " + esc(errMsg(e)) + "</p>";
    }
  }

  function openStyleEditor(style, isNew) {
    window.CitadorStyleUI.openEditor(style, {
      onSave: function (s) {
        var saved = ST.save(s);
        applyStyle(saved);
      },
      sampleItems: sampleForEditor(),
      isNew: isNew
    });
  }

  function sampleForEditor() {
    var out = [];
    var docIds = orderFromNumbers().slice(0, 4);
    docIds.forEach(function (k) { var it = itemFor(k); if (it) out.push(it); });
    return out;
  }

  // ---------------------------------------------------------------------------
  // Volver a comprobar las referencias (retracciones), pensado para antes de enviar el manuscrito
  // ---------------------------------------------------------------------------
  function renderQCBox() {
    var el = $("qcLast"); if (!el) return;
    var c = doc.qcCheck;
    el.innerHTML = c && c.at ? "Última comprobación: " + esc(fmtDay(c.at)) + " · " + plural(c.checked || 0, "referencia", "referencias") +
      (c.retracted ? " · <span class='qc-retracted strong'>" + plural(c.retracted, "retractada", "retractadas") + "</span>" : "") +
      (c.concern ? " · <span class='qc-concern strong'>" + c.concern + " con expresión de preocupación</span>" : "") : "Aún no se han comprobado las referencias de este documento.";
  }

  function recheckRefs() {
    var cited = Object.keys(state.inDoc).filter(function (k) { return state.inDoc[k]; });
    var keys = cited.length ? cited : Object.keys(doc.items);
    if (!keys.length) { status("Este documento aún no tiene referencias.", "error"); return Promise.resolve(); }
    keys.sort(function (a, b) { return (state.numbers[a] || 1e9) - (state.numbers[b] || 1e9); });
    var list = keys.map(function (k) { return { key: k, item: itemFor(k) }; }).filter(function (x) { return x.item; });
    var before = {};
    list.forEach(function (x) { var q = qcFor(x.key, x.item); before[x.key] = { retracted: !!q.retracted, concern: !!q.concern }; });
    var btn = $("btnRecheck");
    if (btn) btn.disabled = true;
    status("Comprobando " + plural(list.length, "referencia", "referencias") + " en PubMed y Crossref…", "", true);
    return I.checkRetractions(list, {
      onProgress: function (d, t) { status("Comprobando en PubMed y Crossref… " + d + " de " + t, "", true); }
    }).then(function (res) {
      var ret = [], eoc = [], noid = [], err = [], ok = 0;
      res.forEach(function (r) {
        var it = itemFor(r.key);
        if (r.status === "noid") { noid.push(r.key); return; }
        if (r.status === "error") { err.push(r.key); return; }
        ok++;
        applyQC(r.key, { checked: true, retracted: !!r.retracted, retractionNote: r.retractionNote, concern: r.concern }, r.sources.join(" + "));
        if (r.retracted) ret.push({ key: r.key, note: r.retractionNote, isNew: !before[r.key].retracted });
        else if (r.concern) eoc.push({ key: r.key, note: r.concern, isNew: !before[r.key].concern });
      });
      doc.qcCheck = { at: new Date().toISOString(), checked: ok, retracted: ret.length, concern: eoc.length };
      saveDoc();
      status(ret.length ? "⚠ " + plural(ret.length, "referencia retractada", "referencias retractadas") : "Comprobación terminada", ret.length ? "error" : "ok");
      renderCiteList(); renderLibList(); renderQCBox(); renderEditPanel();
      function line(k, note, isNew) {
        var it = itemFor(k) || {};
        var n = state.numbers[k] && cfg().intext.mode !== "author-year" ? "<span class='num'>" + state.numbers[k] + "</span> " : "";
        return "<li>" + n + "<strong>" + esc(authorsShort(it)) + ".</strong> " + esc(it.title || "") + (isNew ? " <span class='qcnew'>nueva</span>" : "") +
          (note ? "<div class='small muted'>" + esc(note) + "</div>" : "") + "</li>";
      }
      var html = "<p>" + plural(ok, "referencia comprobada", "referencias comprobadas") + " de " + list.length + (cited.length ? " citadas" : "") + " en el documento.</p>";
      if (ret.length) html += "<div class='qcwarn'><p><strong>Retractadas (" + ret.length + ")</strong>" + (ret.some(function (x) { return x.isNew; }) ? " · «nueva»: no estaba marcada cuando se añadió" : "") + "</p><ul class='qclist'>" +
        ret.map(function (x) { return line(x.key, x.note, x.isNew); }).join("") + "</ul></div>";
      if (eoc.length) html += "<div class='qcwarn concern'><p><strong>Con expresión de preocupación (" + eoc.length + ")</strong></p><ul class='qclist'>" +
        eoc.map(function (x) { return line(x.key, x.note, x.isNew); }).join("") + "</ul></div>";
      if (!ret.length && !eoc.length && ok) html += "<p class='okline'>✓ Ninguna está retractada ni tiene una expresión de preocupación.</p>";
      if (noid.length) html += "<p class='small'><strong>Sin PMID ni DOI (" + noid.length + "):</strong> no se pueden comprobar. Revísalas a mano.</p><ul class='qclist small'>" + noid.map(function (k) { return line(k); }).join("") + "</ul>";
      if (err.length) html += "<p class='small error'><strong>No se han podido comprobar (" + err.length + ")</strong> por un problema de conexión o porque PubMed o Crossref no las encuentran. Vuelve a intentarlo más tarde.</p><ul class='qclist small'>" + err.map(function (k) { return line(k); }).join("") + "</ul>";
      html += "<p class='hint'>Solo se envían a PubMed y Crossref los PMID y DOI de las referencias; el texto del documento no sale del equipo.</p>";
      return showDlg("Comprobación de las referencias", html, []);
    }).catch(function (e) {
      status("No se pudo hacer la comprobación: " + errMsg(e), "error");
    }).then(function () { if (btn) btn.disabled = false; });
  }

  // ---------------------------------------------------------------------------
  // Diálogos
  // ---------------------------------------------------------------------------
  function showDlg(title, bodyHtml, actions) {
    return new Promise(function (resolve) {
      $("dlgTitle").textContent = title;
      $("dlgBody").innerHTML = bodyHtml;
      var box = $("dlgActions");
      box.innerHTML = "";
      var hasCancel = actions.some(function (a) { return a.value === false; });
      if (!hasCancel) {
        var close = document.createElement("button");
        close.className = "secondary";
        close.textContent = "Cerrar";
        close.onclick = function () { $("dlg").hidden = true; resolve(null); };
        box.appendChild(close);
      }
      actions.forEach(function (a) {
        var b = document.createElement("button");
        b.className = a.cls || "secondary";
        b.textContent = a.label;
        b.onclick = function () {
          var r = a.fn ? a.fn() : a.value;
          if (r === false) return;
          $("dlg").hidden = true;
          resolve(a.value !== undefined ? a.value : r);
        };
        box.appendChild(b);
      });
      $("dlg").hidden = false;
    });
  }

  function confirmDlg(title, html, okLabel, danger) {
    return showDlg(title, html, [{ label: "Cancelar", cls: "secondary", value: false }, { label: okLabel, cls: danger ? "danger-btn" : "primary", value: true }]);
  }

  function askText(title, label, value) {
    return showDlg(title, "<label class='stack'>" + esc(label) + "<input id='askInput' class='field' value='" + esc(value || "") + "'></label>",
      [{ label: "Cancelar", cls: "secondary", value: false }, { label: "Guardar", cls: "primary", fn: function () { return $("askInput").value.trim() || false; } }])
      .then(function (v) { return typeof v === "string" ? v : null; });
  }

  window.CitadorDialogs = { show: showDlg, confirm: confirmDlg, ask: askText, status: status, errMsg: errMsg };

  // ---------------------------------------------------------------------------
  // Convertir citas escritas a mano (o de EndNote, Mendeley, Zotero ya convertidas en texto)
  // ---------------------------------------------------------------------------
  var CV = window.CitadorConvert, D = window.CitadorDetect;
  var conv = null;   // {name, entries, fromFile, colId, parsed, plan, filter, format, replaceBib}

  function convDeps() {
    return { parseIntextCore: D.parseIntextCore, inferStyle: D.inferStyle, E: E, B: B,
      styleName: conv && conv.name ? "Estilo de " + conv.name.slice(0, 40) : "Estilo del manuscrito" };
  }

  /** Bibliotecas que vienen del buscador, la más reciente primero; después, el resto. */
  function convLibraries() {
    var cols = S.collections();
    var fromB = cols.filter(function (c) { return c.manuscript; }).sort(function (a, b) { return String(b.manuscript.imported).localeCompare(String(a.manuscript.imported)); });
    return fromB.concat(cols.filter(function (c) { return !c.manuscript; }));
  }

  function openConvert() {
    conv = { step: "choose" };
    setView("convert");
  }

  function renderConvert() {
    var box = $("cvBody");
    if (!box) return;
    $("cvBar").hidden = conv.step !== "review";
    if (conv.step === "choose") return renderConvertChoose(box);
    if (conv.step === "review") return renderConvertReview(box);
    if (conv.step === "report") return renderConvertReport(box);
  }

  function renderConvertChoose(box) {
    var libs = convLibraries();
    $("cvSub").textContent = "Cambia las citas escritas a mano por citas del Citador.";
    box.innerHTML =
      "<div class='block'>" +
      "<p class='hint'>Las citas pueden estar en corchetes [1], entre paréntesis (1) o en superíndice ¹, con rangos y listas (3-5, 1,4,7); también autor-año. Si el manuscrito se hizo con EndNote, Mendeley o Zotero, primero hay que convertir sus citas en texto.</p>" +
      "<p class='warn'>Guarda antes una copia del documento. Después podrás revertir la conversión desde aquí.</p>" +
      "</div><div class='block'>" +
      "<h2>Sin biblioteca: buscar las referencias</h2>" +
      "<p class='hint'>El Citador lee la lista de referencias del final del manuscrito y la abre en el Buscador, en una ventana grande. Allí se buscan en PubMed y Crossref y las validas. Al terminar, entran en la biblioteca del documento y se convierten todas las citas y la bibliografía. A Internet solo va la lista de referencias, no el texto del manuscrito.</p>" +
      "<div class='row end'><button class='primary' id='cvBuscar'>Buscar las referencias de la lista</button></div>" +
      "<div id='cvMsgB'></div>" +
      "</div><div class='block'>" +
      "<h2>Ya tengo la biblioteca del manuscrito</h2>" +
      "<label class='stack'>Biblioteca<select id='cvCol' class='field'>" +
      libs.map(function (c, i) {
        return "<option value='" + esc(c.id) + "'" + (i === 0 ? " selected" : "") + ">" + esc(c.name) + " (" + c.keys.length + ")" + (c.manuscript ? " · buscador" : "") + "</option>";
      }).join("") + "<option value=''>—</option></select></label>" +
      "<div class='row'><label class='secondary filebtn'>Otro archivo .citador…<input type='file' id='cvFile' accept='.citador,.json,.ris,.nbib,.bib'></label></div>" +
      (libs.length && libs[0].manuscript ? "" : "<p class='hint'>Lo ideal es la biblioteca que exporta el buscador de referencias: guarda el número de cada referencia en el manuscrito. Con otra biblioteca, el Citador lee la lista numerada del final del documento y empareja cada entrada por DOI, PMID o título.</p>") +
      "<div class='row end'><button class='secondary' id='cvRead'>Leer el documento</button></div>" +
      "<div id='cvMsg'></div></div>" +
      (doc.conversion ? "<div class='block'><h2>Conversión anterior</h2><p class='hint'>" + esc(convDoneLine(doc.conversion)) + "</p><button class='secondary' id='cvRevert'>Revertir la conversión</button></div>" : "");
    $("cvRead").onclick = startConvert;
    $("cvBuscar").onclick = startBuscador;
    $("cvFile").onchange = function () { if (this.files[0]) { $("cvCol").value = ""; startConvert(); } };
    if ($("cvRevert")) $("cvRevert").onclick = revertConvert;
  }

  function convDoneLine(c) {
    var d = c.date ? new Date(c.date) : null;
    return plural(c.converted || 0, "cita convertida", "citas convertidas") + (d ? " el " + d.toLocaleDateString("es") : "") + (c.library ? " con «" + c.library + "»" : "") +
      (c.bibliography && c.bibliography.replaced ? "; lista de referencias sustituida" : "");
  }

  // ---------- Buscador de referencias en una ventana grande ----------
  function convMsgB(html, kind) { var m = $("cvMsgB"); if (m) m.innerHTML = "<p class='" + (kind || "hint") + "'>" + html + "</p>"; }

  function liveFieldsMsg(live) {
    var kinds = live.map(function (x) { return /EN\./.test(x.kind) ? "EndNote" : /ZOTERO/.test(x.kind) ? "Zotero" : "Mendeley"; })
      .filter(function (x, i, a) { return a.indexOf(x) === i; });
    return "El documento todavía tiene las citas de " + kinds.join(" y ") + " como campos activos. Conviértelas antes en texto normal: " +
      "en EndNote, pestaña EndNote › <i>Convert Citations and Bibliography</i> › <i>Convert to Plain Text</i> (crea una copia sin campos; abre esa copia y repite); " +
      "en Mendeley o Zotero, <i>Unlink citations</i> / <i>Desvincular citas</i>.";
  }

  /** Lee la lista del final del manuscrito y la abre en el Buscador. */
  function startBuscador() {
    if (!window.CitadorBridge) { convMsgB("Falta el módulo del Buscador.", "error"); return; }
    convMsgB("Leyendo la lista de referencias…");
    adapter.readForConversion().then(function (parsed) {
      if (parsed.fields && parsed.fields.length) { convMsgB(liveFieldsMsg(parsed.fields), "warn"); return; }
      var list = CV.tableFromList(parsed.paragraphs, [], 0);
      var refs = list ? list.rows.map(function (r) { return { n: r.n, text: r.text }; }) : [];
      var name = cfg().libName || "Referencias del manuscrito";
      convMsgB(refs.length
        ? plural(refs.length, "referencia encontrada", "referencias encontradas") + " en la lista. Se abre el Buscador: búscalas, valídalas y pulsa «Enviar al Citador»."
        : "No encuentro la lista de referencias (con un encabezado «References», «Referencias» o «Bibliografía»). Se abre el Buscador vacío: pega la lista allí.");
      conv.buscador = window.CitadorBridge.openBuscador({ name: name, refs: refs }, {
        onResult: receiveFromBuscador,
        onCancel: function () { convMsgB("Se ha cerrado el Buscador sin enviar referencias."); },
        onError: function (m) { convMsgB(esc(m), "error"); }
      });
    }).catch(function (e) { convMsgB("No se pudo leer el documento: " + esc(errMsg(e)), "error"); });
  }

  /** Añade una referencia solo a la biblioteca del documento (no a la personal). Devuelve su clave. */
  function addDocOnly(it) {
    var c = cleanItem(it);
    if (X) X.ensure(c);
    var doi = c.DOI && String(c.DOI).toLowerCase(), sid = c.srb && c.srb.id;
    var found = Object.keys(doc.items).filter(function (k) {
      var d = doc.items[k];
      return (doi && d.DOI && String(d.DOI).toLowerCase() === doi) || (c.PMID && d.PMID && String(d.PMID) === String(c.PMID)) || (sid && d.srb && d.srb.id === sid);
    })[0];
    if (found) return found;
    var k = S.newKey(6);
    c.id = k;
    doc.items[k] = c;
    doc.docOnly = doc.docOnly || {};
    doc.docOnly[k] = true;
    return k;
  }

  /** Llegan del Buscador las referencias validadas: a la biblioteca del documento (y a la personal si se marcó) y conversión. */
  function receiveFromBuscador(r) {
    var items = (r.items || []).filter(Boolean);
    if (!items.length) { convMsgB("El Buscador no ha enviado ninguna referencia validada.", "warn"); return; }
    var keys = items.map(function (it) {
      if (r.personal) { var k = S.addItems([it], doc.items).keys[0]; addToDoc([k]); return k; }
      return addDocOnly(it);
    });
    if (r.personal) {
      var refs = {};
      items.forEach(function (it, i) { var n = it.srb && it.srb.source && parseInt(it.srb.source.manuscriptRef, 10); if (n && keys[i]) refs[keys[i]] = n; });
      S.createCollection(r.name || "Referencias del manuscrito", keys.filter(function (k, i, a) { return k && a.indexOf(k) === i; }),
        { manuscript: { tool: "buscador", refs: refs, imported: new Date().toISOString() } });
    }
    saveDoc();
    status(plural(items.length, "referencia recibida", "referencias recibidas") + " del Buscador" + (r.personal ? " (también en tu biblioteca)" : "") + ". Convirtiendo citas…", "", true);
    conv.name = r.name || "Referencias del manuscrito";
    conv.fromFile = false; conv.fromBuscador = true;
    conv.entries = items.map(function (it, i) { var c = JSON.parse(JSON.stringify(it)); return { key: keys[i], item: c }; });
    // el documento puede haber cambiado mientras se buscaba: se vuelve a leer
    adapter.readForConversion().then(function (parsed) {
      conv.parsed = parsed;
      conv.plan = CV.plan(parsed, conv.entries, convDeps());
      var p = conv.plan;
      if (!p.mode || !p.citations.length) { conv.step = "choose"; renderConvert(); convMsgB("Las referencias están en la biblioteca del documento, pero no he encontrado citas escritas a mano en el texto.", "warn"); return; }
      conv.format = "manuscript";
      conv.replaceBib = !!(p.bibliography && p.bibliography.complete);
      var safe = p.citations.filter(function (c) { return c.state === "safe" && c.keys.length; });
      if (!safe.length) { conv.filter = "review"; conv.step = "review"; renderConvert(); return; }
      conv.pendingReview = p.citations.length - safe.length;
      setView("convert");
      return applyConvert(safe);
    }).catch(function (e) { status("No se pudo convertir: " + errMsg(e), "error"); });
  }

  /** Después de convertir de golpe: revisar las citas que quedaron como texto. */
  function reviewRemaining() {
    var kind = conv.plan && conv.plan.kind;
    adapter.readForConversion().then(function (parsed) {
      conv.parsed = parsed;
      conv.plan = CV.plan(parsed, conv.entries, Object.assign(convDeps(), { kind: kind, remaining: true }));
      conv.preview = null;
      conv.filter = "review";
      conv.step = conv.plan.citations.length ? "review" : "choose";
      renderConvert();
    });
  }

  function convMsg(html, kind) { var m = $("cvMsg"); if (m) m.innerHTML = "<p class='" + (kind || "hint") + "'>" + html + "</p>"; }

  function startConvert() {
    var f = $("cvFile") && $("cvFile").files[0];
    var colId = $("cvCol") && $("cvCol").value;
    var getEntries;
    if (f) {
      getEntries = readFile(f).then(function (text) {
        var lib = parseCitadorLibrary(text);
        var items = lib ? lib.items : I.parseFile(text, f.name).items;
        if (!items || !items.length) throw new Error("El archivo no tiene referencias.");
        return { name: (lib && lib.name) || f.name.replace(/\.[^.]+$/, ""), fromFile: true,
          entries: items.map(function (it, i) { return { key: "t" + i, item: JSON.parse(JSON.stringify(it)) }; }) };
      });
    } else if (colId) {
      var col = S.collections().filter(function (c) { return c.id === colId; })[0];
      var refs = (col.manuscript && col.manuscript.refs) || {};
      getEntries = Promise.resolve({ name: col.name, fromFile: false, colId: colId, entries: col.keys.filter(function (k) { return S.getItem(k); }).map(function (k) {
        var it = cleanItem(S.getItem(k));
        it.srb = it.srb || {};
        // número del manuscrito guardado al importar la biblioteca del buscador
        if (refs[k]) it.srb.source = Object.assign({}, it.srb.source || {}, { manuscriptRef: refs[k] });
        else if (it.srb.source) { it.srb.source = Object.assign({}, it.srb.source); delete it.srb.source.manuscriptRef; }
        return { key: k, item: it };
      }) });
    } else { convMsg("Elige la biblioteca del manuscrito.", "warn"); return; }
    convMsg("Leyendo el documento…");
    getEntries.then(function (src) {
      Object.assign(conv, src);
      return adapter.readForConversion().then(function (parsed) {
        conv.parsed = parsed;
        var live = (parsed.fields || []);
        if (live.length) {
          var kinds = live.map(function (x) { return /EN\./.test(x.kind) ? "EndNote" : /ZOTERO/.test(x.kind) ? "Zotero" : "Mendeley"; })
            .filter(function (x, i, a) { return a.indexOf(x) === i; });
          convMsg("El documento todavía tiene las citas de " + kinds.join(" y ") + " como campos activos. Conviértelas antes en texto normal: " +
            "en EndNote, pestaña EndNote › <i>Convert Citations and Bibliography</i> › <i>Convert to Plain Text</i> (crea una copia sin campos; abre esa copia y repite); " +
            "en Mendeley o Zotero, <i>Unlink citations</i> / <i>Desvincular citas</i>.", "warn");
          return;
        }
        conv.plan = CV.plan(parsed, conv.entries, convDeps());
        var p = conv.plan;
        if (!p.mode || !p.citations.length) { convMsg("No he encontrado citas escritas a mano en el texto.", "warn"); return; }
        if (p.mode === "number" && !p.source) {
          convMsg("La biblioteca no trae el número de cada referencia en el manuscrito y no encuentro la lista numerada del final (con un encabezado «References», «Referencias» o «Bibliografía»).", "warn");
          return;
        }
        conv.filter = p.review ? "review" : "all";
        conv.format = "manuscript";
        conv.replaceBib = !!(p.bibliography && p.bibliography.complete);
        conv.step = "review";
        renderConvert();
      });
    }).catch(function (e) { convMsg("No se pudo leer: " + esc(errMsg(e)), "error"); });
  }

  function itemByKey(k) {
    var e = conv.plan.library.filter(function (x) { return x.key === k; })[0];
    return e ? e.item : null;
  }
  function refShort(k) {
    var it = itemByKey(k);
    if (!it) return "?";
    var a = (it.author || [])[0], y = it.issued && it.issued["date-parts"] && it.issued["date-parts"][0] && it.issued["date-parts"][0][0];
    var who = a ? (a.family || a.literal || "") + ((it.author || []).length > 1 ? " et al." : "") : "";
    var t = String(it.title || "").replace(/\s+/g, " ");
    return (who ? who + (y ? " " + y : "") + " · " : "") + (t.length > 70 ? t.slice(0, 68) + "…" : t);
  }
  function numOf(k) {
    var r = conv.plan.rows.filter(function (x) { return x.key === k; })[0];
    return r ? r.n : "";
  }

  var KIND_LABEL = { brackets: "[1]", parens: "(1)", sup: "superíndice", "author-year": "autor-año" };

  function renderConvertReview(box) {
    var p = conv.plan, bib = p.bibliography;
    $("cvSub").textContent = "Biblioteca: " + conv.name + (p.source === "lista" ? " · números leídos de la lista del manuscrito" : p.source === "buscador" ? " · números del buscador" : "");
    var warn = [];
    if (p.missingNumbers.length) warn.push("<p class='warn'>Se citan números que no están en la tabla: <b>" + esc(p.missingNumbers.join(", ")) + "</b>.</p>");
    if (p.uncited.length) warn.push("<p class='warn'>" + plural(p.uncited.length, "referencia no se cita", "referencias no se citan") + " en el texto: " +
      p.uncited.map(function (k) { return esc((numOf(k) ? numOf(k) + ". " : "") + refShort(k)); }).join("; ") + ".</p>");
    var retr = {};
    p.citations.forEach(function (c) { (c.retracted || []).forEach(function (k) { retr[k] = true; }); });
    if (Object.keys(retr).length) warn.push("<p class='warn danger'>Referencias retractadas: " + Object.keys(retr).map(function (k) { return esc(refShort(k)); }).join("; ") + ".</p>");
    if (p.fields && p.notes && conv.parsed.notes && conv.parsed.notes.length && !conv.parsed.footnotesSupported && adapter.name === "word")
      warn.push("<p class='hint'>Esta versión de Word no deja editar las notas al pie desde un complemento: las citas de las notas se quedarán como texto.</p>");

    var rowsHtml = p.mode === "number" ? "<details class='cvtable'" + (p.rows.some(function (r) { return r.doubt && !r.confirmed; }) ? " open" : "") + "><summary>Tabla número → referencia (" + p.rows.length + ")</summary><ul class='cvrows'>" +
      p.rows.map(function (r) {
        var dbt = r.doubt && !r.confirmed;
        return "<li class='" + (dbt ? "doubt" : "") + "'><b>" + r.n + "</b> " + (r.key ? esc(refShort(r.key)) : "<span class='muted'>sin referencia en la biblioteca</span>") +
          " <span class='muted'>· " + esc(r.how || "") + "</span>" +
          (dbt || (p.source === "lista" && !r.key) ? "<div class='row'><select class='field small' data-row='" + r.n + "'><option value=''>—</option>" +
            p.library.map(function (e) { return "<option value='" + esc(e.key) + "'" + (e.key === r.key ? " selected" : "") + ">" + esc(refShort(e.key)) + "</option>"; }).join("") +
            "</select><button class='secondary small' data-confirm='" + r.n + "'>Confirmar</button></div>" : "") + "</li>";
      }).join("") + "</ul></details>" : "";

    var rep = p.styleReport || {};
    if (p.style && rep.analyzed) warn.push("<p class='hint'>Estilo de la lista detectado: reproduce <b>" + rep.exact + " de " + rep.analyzed + "</b> referencias exactamente" +
      (rep.exact < rep.analyzed ? " (las diferencias suelen venir de los datos de PubMed, no del estilo)" : "") + ".</p>");
    if (!conv.preview) { try { conv.preview = CV.preview(p, convDeps()); } catch (e) { conv.preview = { changes: [] }; } }
    if (p.mode === "author-year" && conv.preview.changes.length) warn.push("<details class='cvtable'><summary>" + plural(conv.preview.changes.length, "cita cambiará de texto", "citas cambiarán de texto") + "</summary><ul class='cvrep'>" +
      conv.preview.changes.map(function (c) { return "<li>«" + esc(c.original) + "» → «" + esc(c.citador) + "»</li>"; }).join("") +
      "</ul><p class='hint'>Casi siempre porque el año o el autor de la biblioteca (PubMed) no coincide con el del manuscrito. Puedes corregir la referencia después.</p></details>");
    var c0 = cfg();
    var manu = p.intext ? describeIntext(p.intext) : "";
    var opts = "<label class='stack'>Formato después de convertir<select id='cvFormat' class='field'>" +
      "<option value='manuscript'" + (conv.format === "manuscript" ? " selected" : "") + ">Como en el manuscrito: " + esc(manu) + "</option>" +
      "<option value='active'" + (conv.format === "active" ? " selected" : "") + ">Estilo activo: " + esc(currentStyleName()) + ", " + esc(describeIntext(c0.intext)) + "</option></select></label>" +
      (bib ? "<label class='check'><input type='checkbox' id='cvBib'" + (conv.replaceBib ? " checked" : "") + "> Sustituir la lista escrita a mano (" + bib.entries.length + " referencias) por la bibliografía del Citador</label>" +
        (bib.complete ? "" : "<p class='hint'>" + plural(bib.unknown.length, "entrada de la lista no está", "entradas de la lista no están") + " en la biblioteca.</p>") :
        "<p class='hint'>No encuentro la lista de referencias escrita a mano: la bibliografía del Citador irá al final.</p>");

    var cites = p.citations.filter(function (c) { return conv.filter === "all" || c.state === conv.filter; });
    var list = cites.map(function (c) {
      var refs = (c.keys || []).map(function (k) {
        return "<div class='cvref" + ((c.retracted || []).indexOf(k) >= 0 ? " retracted" : "") + "'>" + (p.mode === "number" ? "<b>" + numOf(k) + "</b> " : "") + esc(refShort(k)) +
          ((c.retracted || []).indexOf(k) >= 0 ? " <span class='badge danger'>retractada</span>" : "") + "</div>";
      }).join("");
      return "<li class='cvcite " + c.state + "' data-cv='" + c.id + "'>" +
        "<div class='cvtop'><label class='check'><input type='checkbox' data-sel='" + c.id + "'" + (c.selected ? " checked" : "") + (c.keys && c.keys.length ? "" : " disabled") + "></label>" +
        "<span class='badge " + c.state + "'>" + (c.state === "safe" ? "Segura" : "Revisar") + "</span>" +
        (c.area === "fn" ? "<span class='badge'>nota " + (c.note + 1) + "</span>" : "") + (c.inTable ? "<span class='badge'>tabla</span>" : "") +
        (p.mode === "number" ? "<input class='field small cvnums' data-nums='" + c.id + "' value='" + esc(numsText(c.nums)) + "' aria-label='Números de la cita'>" : "") + "</div>" +
        "<div class='cvfrag' data-go='" + c.id + "' title='Ver en el documento'>…" + esc(c.before.slice(-70)) + "<mark>" + esc(c.text) + "</mark>" + esc(c.after) + "…</div>" +
        refs + (c.reasons && c.reasons.length ? "<div class='cvwhy'>" + c.reasons.map(esc).join(" · ") + "</div>" : "") +
        (c.info ? "<div class='cvwhy muted'>" + esc(c.info) + "</div>" : "") + "</li>";
    }).join("");

    box.innerHTML = "<div class='block'>" +
      "<p><b>" + p.citations.length + "</b> citas " + (p.mode === "number" ? "numéricas" : "autor-año") + ": <b>" + p.safe + "</b> seguras, <b>" + p.review + "</b> para revisar" +
      (p.dataLike ? ". " + plural(p.dataLike, "número entre paréntesis se ha tratado como dato", "números entre paréntesis se han tratado como datos") + " (p. ej. «28 (14)»)" : "") + ".</p>" +
      warn.join("") + rowsHtml + opts + "</div>" +
      "<div class='block'><div class='chips'>" +
      [["all", "Todas", p.citations.length], ["review", "Revisar", p.review], ["safe", "Seguras", p.safe]].map(function (f) {
        return "<button class='chip" + (conv.filter === f[0] ? " is-on" : "") + "' data-filter='" + f[0] + "'>" + f[1] + " (" + f[2] + ")</button>";
      }).join("") + "</div><ul class='cvlist'>" + (list || "<li class='muted'>Nada en esta lista.</li>") + "</ul></div>";
    updateConvertBar();

    Array.prototype.forEach.call(box.querySelectorAll("[data-filter]"), function (b) { b.onclick = function () { conv.filter = b.dataset.filter; renderConvert(); }; });
    Array.prototype.forEach.call(box.querySelectorAll("[data-sel]"), function (b) { b.onchange = function () { cvById(b.dataset.sel).selected = b.checked; updateConvertBar(); }; });
    Array.prototype.forEach.call(box.querySelectorAll("[data-nums]"), function (inp) {
      inp.onchange = function () {
        var c = cvById(inp.dataset.nums);
        if (!CV.setNumbers(p, c, inp.value)) { status("Escribe números, rangos o listas: 3, 3-5, 1,4,7", "error"); inp.value = numsText(c.nums); return; }
        recount(); renderConvert();
      };
    });
    Array.prototype.forEach.call(box.querySelectorAll("[data-go]"), function (el) {
      el.onclick = function () {
        var c = cvById(el.dataset.go);
        adapter.selectConversionTarget(opFor(c)).then(function (ok) { if (!ok) status("No encuentro esa cita en el documento", "error"); });
      };
    });
    Array.prototype.forEach.call(box.querySelectorAll("[data-confirm]"), function (b) {
      b.onclick = function () {
        var n = b.dataset.confirm, sel = box.querySelector("select[data-row='" + n + "']");
        CV.setRow(p, n, sel && sel.value ? sel.value : null, true);
        renderConvert();
      };
    });
    if ($("cvFormat")) $("cvFormat").onchange = function () { conv.format = this.value; };
    if ($("cvBib")) $("cvBib").onchange = function () { conv.replaceBib = this.checked; };
  }

  function recount() {
    var p = conv.plan;
    p.safe = p.citations.filter(function (c) { return c.state === "safe"; }).length;
    p.review = p.citations.length - p.safe;
    p.missingNumbers = [];
    p.citations.forEach(function (c) { (c.missing || []).forEach(function (n) { if (p.missingNumbers.indexOf(n) < 0) p.missingNumbers.push(n); }); });
  }

  function cvById(id) { return conv.plan.citations.filter(function (c) { return String(c.id) === String(id); })[0]; }
  function numsText(nums) {
    if (!nums || !nums.length) return "";
    var out = [], i = 0;
    while (i < nums.length) {
      var j = i;
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
      out.push(j - i >= 2 ? nums[i] + "-" + nums[j] : j > i ? nums[i] + "," + nums[j] : String(nums[i]));
      i = j + 1;
    }
    return out.join(",");
  }
  function describeIntext(ix) {
    ix = E.normalizeIntext(ix || {});
    if (ix.mode === "author-year") return "autor-año";
    var f = ix.sup ? "superíndice" : ix.enclose === "brackets" ? "[1]" : ix.enclose === "parens" ? "(1)" : "1";
    var pp = ix.punct === "after" ? " tras el punto" : ix.punct === "before" ? " antes del punto" : "";
    return f + pp;
  }
  function currentStyleName() {
    var c = cfg(), st = c.styleDef || ST.find(c.styleId);
    return st ? st.name : c.styleId;
  }
  function opFor(c) {
    var parsed = conv.parsed;
    var same = parsed.wordTexts && parsed.wordTexts.length === parsed.paragraphs.length;
    var para = c.area === "fn" ? parsed.notes[c.note].paragraphs[c.p] : parsed.paragraphs[c.p];
    return { area: c.area, note: c.note, p: c.p, from: c.from, to: c.to, text: c.text, paraText: same || c.area === "fn" ? null : para.text };
  }

  function updateConvertBar() {
    var p = conv.plan;
    var safe = p.citations.filter(function (c) { return c.state === "safe" && c.keys.length; }).length;
    var sel = p.citations.filter(function (c) { return c.selected && c.keys.length; }).length;
    $("cvSafe").textContent = "Convertir las seguras (" + safe + ")";
    $("cvSafe").disabled = !safe;
    $("cvSel").textContent = "Convertir seleccionadas (" + sel + ")";
    $("cvSel").disabled = !sel;
  }

  function convertNow(which) {
    var p = conv.plan;
    var chosen = p.citations.filter(function (c) { return c.keys && c.keys.length && (which === "safe" ? c.state === "safe" : c.selected); });
    if (!chosen.length) return;
    var ask = conv.replaceBib && p.bibliography
      ? confirmDlg("Sustituir la lista de referencias", "Se borrará la lista escrita a mano (" + plural(p.bibliography.entries.length, "referencia", "referencias") + ") y en su lugar irá la bibliografía del Citador. Podrás revertirlo después.", "Convertir")
      : Promise.resolve(true);
    ask.then(function (ok) { if (ok) applyConvert(chosen); });
  }

  function applyConvert(chosen) {
    var p = conv.plan, parsed = conv.parsed;
    status("Convirtiendo " + plural(chosen.length, "cita", "citas") + "…", "", true);
    // 1. referencias en la biblioteca y en el documento
    var keyMap = {};
    conv.entries.forEach(function (e) {
      var it = cleanItem(e.item);
      if (conv.fromFile) {
        var r = S.addItems([it], doc.items);
        keyMap[e.key] = r.keys[0];
        if (r.existing) adoptInto(r.keys[0], it);
      } else {
        keyMap[e.key] = e.key;
        if (S.getItem(e.key)) adoptInto(e.key, it);
        else if (doc.items[e.key]) { var dc = cleanItem(it); dc.id = e.key; doc.items[e.key] = dc; }
      }
    });
    var realKeys = conv.entries.map(function (e) { return keyMap[e.key]; }).filter(Boolean);
    if (conv.fromFile) {
      var refs = {};
      p.rows.forEach(function (r) { if (r.key && keyMap[r.key]) refs[keyMap[r.key]] = r.n; });
      S.createCollection(conv.name, realKeys, p.source === "buscador" ? { manuscript: { tool: "buscador", refs: refs, imported: new Date().toISOString() } } : null);
    }
    var used = [];
    chosen.forEach(function (c) { c.keys.forEach(function (k) { if (used.indexOf(keyMap[k]) < 0) used.push(keyMap[k]); }); });
    addToDoc(used);

    // 2. citas y bibliografía en Word
    var ops = chosen.map(function (c) {
      var o = opFor(c);
      o.cid = S.newKey(5);
      o.keys = c.keys.map(function (k) { return keyMap[k]; });
      o.loc = {};
      Object.keys(c.loc || {}).forEach(function (k) { o.loc[keyMap[k]] = c.loc[k]; });
      o.src = c;
      return o;
    });
    var bib = null, bibOriginal = null;
    if (p.bibliography) {
      var same = parsed.wordTexts && parsed.wordTexts.length === parsed.paragraphs.length;
      var b0 = p.bibliography;
      var replace = !!conv.replaceBib;
      bib = { from: b0.from, to: b0.to, replace: replace,
        fromText: same ? null : parsed.paragraphs[b0.from].text, toText: same ? null : parsed.paragraphs[b0.to].text };
      if (replace) {
        bibOriginal = [];
        for (var i = b0.from; i <= b0.to; i++) bibOriginal.push({ text: parsed.paragraphs[i].text, runs: parsed.paragraphs[i].runs });
      }
    }
    var before = JSON.parse(JSON.stringify(cfg()));
    return adapter.applyConversion(ops, bib).then(function (res) {
      ops.forEach(function (o) {
        if (o.notFound) return;
        var pt = (o.area === "fn" ? parsed.notes[o.note].paragraphs[o.p] : parsed.paragraphs[o.p]).text;
        doc.cites[o.cid] = { ids: o.keys, loc: o.loc,
          conv: { text: o.text, sup: !!o.src.sup && !o.src.unicode, kind: o.src.kind, nums: o.src.nums || null, area: o.area,
            pre: /[\s\u00a0.,;:]*$/.exec(pt.slice(0, o.from))[0], post: /^[\s\u00a0.,;:]*/.exec(pt.slice(o.to))[0] } };
      });
      doc.conversion = { date: new Date().toISOString(), library: conv.name, source: p.source, converted: res.converted,
        bibliography: { replaced: !!(res.bibliography && bib && bib.replace), paragraphs: res.bibliography ? bibOriginal : null } };
      if (!res.bibliography) return adapter.insertBibliography(null).then(function () { return res; });
      return res;
    }).then(function (res) {
      // 3. formato
      var c = cfg();
      var chain = Promise.resolve();
      if (conv.format === "manuscript" && p.intext) {
        c.intext = E.normalizeIntext(Object.assign({}, c.intext, p.intext));
        var rep = p.styleReport || {};
        var style = p.style && rep.analyzed && rep.exact >= rep.analyzed / 2 ? ST.save(p.style)
          : ST.find(p.mode === "author-year" ? "harvard" : "vancouver");
        if (style.citation) style = Object.assign({}, style, { citation: Object.assign({}, style.citation, p.intext) });
        if (style === p.style || /^user-/.test(style.id)) {
          var shown = {};
          Object.keys(style.templates || {}).forEach(function (t) { (style.templates[t] || []).forEach(function (el) { shown[el.f] = true; if (el.alt) shown[el.alt] = true; }); });
          c.bib.includeDOI = !!shown.doi; c.bib.includePMID = !!shown.pmid; c.bib.includeURL = !!shown.url;
        }
        chain = applyStyle(style, true);
      }
      return chain.then(function () {
        // posición frente al punto: la del manuscrito; si mezcla, se conserva cada una y solo se arreglan espacios
        var ix = cfg().intext;
        if (ix.punct === "keep") {
          ix.punct = "spaceonly";
          return refresh().then(function () { cfg().intext.punct = "keep"; saveDoc(); });
        }
        return refresh();
      }).then(function () { return res; });
    }).then(function (res) {
      saveDoc();
      conv.report = buildReport(chosen, ops, res, keyMap);
      conv.step = "report";
      renderConvert();
      status(plural(res.converted, "cita convertida", "citas convertidas") + (res.notFound ? ". " + plural(res.notFound, "no se pudo localizar", "no se pudieron localizar") : ""), res.notFound ? "error" : "ok", !!res.notFound);
    }).catch(function (e) { status("No se pudo convertir: " + errMsg(e), "error"); });
  }

  function buildReport(chosen, ops, res, keyMap) {
    var p = conv.plan;
    var newN = {};
    (doc.bibliography || []).forEach(function (b) { if (b.n != null) newN[b.key] = b.n; });
    var back = {};
    Object.keys(keyMap).forEach(function (k) { back[keyMap[k]] = k; });
    var changes = [], refChanges = [];
    if (p.mode === "number") {
      ops.forEach(function (o) {
        if (o.notFound) return;
        var d = doc.cites[o.cid];
        var oldNums = o.keys.map(function (k) { return numOf(back[k]); });
        var nn = o.keys.map(function (k) { return newN[k]; });
        if (oldNums.join(",") !== nn.join(",")) changes.push({ before: o.src.before.slice(-50), from: o.text, to: d && d.text || "" });
      });
      Object.keys(newN).forEach(function (k) {
        var old = numOf(back[k]);
        if (old && old !== newN[k]) refChanges.push({ from: old, to: newN[k], label: refShort(back[k]) });
      });
      refChanges.sort(function (a, b) { return a.from - b.from; });
    }
    var retr = [];
    chosen.forEach(function (c) { (c.retracted || []).forEach(function (k) { if (retr.indexOf(k) < 0) retr.push(k); }); });
    return {
      converted: res.converted, notFound: ops.filter(function (o) { return o.notFound; }).map(function (o) { return o.text + (typeof o.notFound === "string" ? " (" + o.notFound + ")" : ""); }),
      excluded: p.citations.length - chosen.length,
      missing: p.missingNumbers.slice(), uncited: p.uncited.map(function (k) { return (numOf(k) ? numOf(k) + ". " : "") + refShort(k); }),
      changes: changes, refChanges: refChanges, retracted: retr.map(refShort), bibliography: res.bibliography
    };
  }

  function renderConvertReport(box) {
    var r = conv.report;
    $("cvSub").textContent = "Conversión terminada";
    var li = function (arr, fn) { return "<ul class='cvrep'>" + arr.map(function (x) { return "<li>" + fn(x) + "</li>"; }).join("") + "</ul>"; };
    box.innerHTML = "<div class='block'>" +
      "<ul class='rules'><li><b>" + plural(r.converted, "cita convertida", "citas convertidas") + "</b></li>" +
      "<li>" + plural(r.excluded, "cita excluida", "citas excluidas") + " (siguen como texto)</li>" +
      (r.notFound.length ? "<li class='danger'>" + plural(r.notFound.length, "cita no se pudo localizar", "citas no se pudieron localizar") + ": " + esc(r.notFound.join(", ")) + "</li>" : "") +
      "<li>" + (r.bibliography ? "Bibliografía del Citador insertada" + (doc.conversion.bibliography.replaced ? " en lugar de la lista escrita a mano" : "") : "Bibliografía: sin cambios") + "</li></ul>" +
      (r.missing.length ? "<p class='warn'>Números citados sin referencia: <b>" + esc(r.missing.join(", ")) + "</b></p>" : "") +
      (r.uncited.length ? "<p class='warn'>Referencias que no se citan: " + esc(r.uncited.join("; ")) + "</p>" : "") +
      (r.retracted.length ? "<p class='warn danger'>Se han convertido citas a referencias retractadas: " + esc(r.retracted.join("; ")) + "</p>" : "") +
      (r.refChanges.length ? "<h2>Cambios de numeración</h2><p class='hint'>El manuscrito no seguía el orden de aparición; el Citador numera por orden de aparición.</p>" +
        li(r.refChanges, function (x) { return "Referencia <b>" + x.from + "</b> → <b>" + x.to + "</b> · " + esc(x.label); }) +
        "<details><summary>" + plural(r.changes.length, "cita cambia", "citas cambian") + " de número</summary>" +
        li(r.changes, function (x) { return "…" + esc(x.before) + " «" + esc(x.from) + "» → «" + esc(x.to) + "»"; }) + "</details>" : (conv.plan.mode === "number" ? "<p class='hint'>Sin cambios de numeración.</p>" : "")) +
      (conv.pendingReview ? "<p class='warn'>" + plural(conv.pendingReview, "cita se ha dejado como texto porque hay que revisarla", "citas se han dejado como texto porque hay que revisarlas") +
        " (paréntesis dudosos, números sin referencia…).</p><div class='row'><button class='secondary' id='cvRest'>Revisar las que faltan</button></div>" : "") +
      "<div class='row'><button class='secondary' id='cvRevert'>Revertir la conversión</button><button class='primary' id='cvDone'>Hecho</button></div></div>";
    if ($("cvRest")) $("cvRest").onclick = function () { conv.pendingReview = 0; reviewRemaining(); };
    $("cvRevert").onclick = revertConvert;
    $("cvDone").onclick = function () { conv = null; setView("cite"); };
  }

  function revertConvert() {
    if (!doc.conversion) return;
    confirmDlg("Revertir la conversión", "Las citas convertidas vuelven a ser texto, como estaban" +
      (doc.conversion.bibliography && doc.conversion.bibliography.replaced ? ", y la bibliografía del Citador se cambia por la lista original" : "") + ".", "Revertir").then(function (ok) {
      if (!ok) return;
      var cites = {};
      Object.keys(doc.cites).forEach(function (cid) { if (doc.cites[cid].conv) cites[cid] = doc.cites[cid].conv; });
      var bp = doc.conversion.bibliography && doc.conversion.bibliography.replaced ? doc.conversion.bibliography.paragraphs : null;
      status("Revirtiendo…", "", true);
      adapter.revertConversion(cites, bp).then(function (res) {
        Object.keys(cites).forEach(function (cid) { delete doc.cites[cid]; });
        doc.conversion = null;
        saveDoc();
        return refresh().then(function () {
          status(plural(res.reverted, "cita devuelta", "citas devueltas") + " a texto" + (res.bibliography ? " y lista original restaurada" : ""), "ok");
          conv = { step: "choose" };
          renderConvert();
        });
      }).catch(function (e) { status("No se pudo revertir: " + errMsg(e), "error"); });
    });
  }

  /** Título, revista y URL del manuscrito en una referencia que ya estaba en la biblioteca (si solo cambian mayúsculas). */
  function adoptInto(key, it) {
    var have = S.getItem(key);
    if (!have) return;
    var same = function (x) { return String(x || "").toLowerCase().replace(/\s*\([^)]*\)\s*$/, "").replace(/^the\s+/, "").replace(/[\s ]+/g, " ").trim(); };
    var upd = JSON.parse(JSON.stringify(have)), ch = false;
    ["title", "container-title", "URL"].forEach(function (f) {
      if (it[f] && have[f] && it[f] !== have[f] && same(it[f]) === same(have[f])) { upd[f] = it[f]; ch = true; }
    });
    if (ch) { S.putItem(key, upd); if (doc.items[key]) { doc.items[key] = cleanItem(upd); doc.items[key].id = key; } }
  }

  // ---------------------------------------------------------------------------
  // Eventos
  // ---------------------------------------------------------------------------
  function setView(v) {
    state.view = v;
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (t) {
      var on = t.getAttribute("data-view") === v;
      t.classList.toggle("is-on", on); t.setAttribute("aria-selected", on);
    });
    ["cite", "library", "format", "convert"].forEach(function (x) { if ($("view-" + x)) $("view-" + x).hidden = x !== v; });
    if (v === "convert") renderConvert();
    if (v === "format") renderFormat();
    if (v === "library") renderLibList();
    if (v === "cite") renderCiteList();
  }

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll(".tab"), function (t) {
      t.onclick = function () { setView(t.getAttribute("data-view")); };
    });
    $("btnRefresh").onclick = function () { status("Actualizando…", "", true); refresh().then(function () { status("Documento actualizado", "ok"); }); };

    // Citar
    var q = $("q");
    q.addEventListener("input", debounce(function () { state.q = q.value; renderCiteList(); }, 120));
    q.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter") return;
      ev.preventDefault();
      state.q = q.value;
      if (I.looksLikeIdentifiers(q.value)) { importIds(q.value, !ev.shiftKey); return; }
      if (state.selected.length) { insertSelected(); return; }
      var first = $("citeList").querySelector("li.ref");
      if (first) toggleSelect(first.getAttribute("data-key"));
      else if (q.value.trim()) pubmedSearch(q.value.trim());
    });
    $("citeScope").onchange = function () { state.citeScope = this.value; renderCiteList(); };
    $("sortSel").onchange = function () { state.sort = this.value; renderCiteList(); };
    $("citeList").addEventListener("click", function (ev) {
      var li = ev.target.closest("li.ref"); if (!li) return;
      toggleSelect(li.getAttribute("data-key"));
    });
    $("citeList").addEventListener("dblclick", function (ev) {
      var li = ev.target.closest("li.ref"); if (!li) return;
      var k = li.getAttribute("data-key");
      if (state.selected.indexOf(k) < 0) state.selected.push(k);
      markSelection();
      insertSelected();
    });
    $("citeList").addEventListener("keydown", function (ev) {
      var li = ev.target.closest("li.ref"); if (!li) return;
      if (ev.key === " ") { ev.preventDefault(); toggleSelect(li.getAttribute("data-key")); }
      if (ev.key === "Enter") { ev.preventDefault(); var k = li.getAttribute("data-key"); if (state.selected.indexOf(k) < 0) state.selected.push(k); insertSelected(); }
    });
    $("btnInsert").onclick = function () { insertSelected(); };
    $("pubmed").addEventListener("click", function (ev) {
      var b = ev.target.closest("button[data-pm]"); if (!b || !state.pubmed) return;
      var it = state.pubmed[parseInt(b.getAttribute("data-pm"), 10)];
      var r = S.addItems([it], doc.items);
      placeImported(r.keys, state.citeScope);
      if (b.getAttribute("data-act") === "cite") insertSelected(r.keys);
      else { status(r.added ? "Añadida" : "Ya estaba en tu biblioteca", "ok"); b.textContent = "Añadida"; b.disabled = true; }
      renderCiteList();
    });

    // Cita seleccionada
    $("editList").addEventListener("click", function (ev) {
      var b = ev.target.closest("button.x"); if (!b) return;
      var cid = state.currentCite, data = doc.cites[cid]; if (!data) return;
      var k = b.getAttribute("data-key");
      data.ids = data.ids.filter(function (x) { return x !== k; });
      if (data.loc) delete data.loc[k];
      if (!data.ids.length) {
        adapter.deleteCitation(cid).then(function () { delete doc.cites[cid]; state.currentCite = null; saveDoc(); return refresh(); });
        return;
      }
      saveDoc(); refresh();
    });
    $("editList").addEventListener("input", debounce(function (ev) {
      var inp = ev.target.closest("input.loc"); if (!inp) return;
      var data = doc.cites[state.currentCite]; if (!data) return;
      data.loc = data.loc || {};
      var v = inp.value.trim();
      if (v) data.loc[inp.getAttribute("data-key")] = v; else delete data.loc[inp.getAttribute("data-key")];
      saveDoc(); refresh();
    }, 500));
    $("editNarrative").onchange = function () {
      var data = doc.cites[state.currentCite]; if (!data) return;
      data.narrative = this.checked; saveDoc(); refresh();
    };
    $("btnDeleteCite").onclick = function () {
      var cid = state.currentCite; if (!cid) return;
      adapter.deleteCitation(cid).then(function () {
        delete doc.cites[cid]; state.currentCite = null; saveDoc();
        return refresh();
      }).then(function () { status("Cita borrada", "ok"); });
    };

    // Biblioteca
    $("btnImportIds").onclick = function () { importIds($("idsBox").value, false); };
    $("fileIn").onchange = function () { if (this.files.length) importFiles(this.files).then(function () { $("fileIn").value = ""; }); };
    $("btnManual").onclick = function () { openItemForm(null); };
    $("impToDoc").checked = S.getPref("importToDoc", true) !== false;
    $("impToDoc").onchange = function () { S.setPref("importToDoc", this.checked); };
    $("libScope").onchange = function () { state.libScope = this.value; renderLibList(); };
    $("libQ").addEventListener("input", debounce(function () { state.libQ = $("libQ").value; renderLibList(); }, 120));
    $("libList").addEventListener("click", function (ev) {
      var b = ev.target.closest("button[data-act]"); if (!b) return;
      var k = b.getAttribute("data-key"), act = b.getAttribute("data-act");
      if (act === "edit") openItemForm(k);
      if (act === "del") deleteItem(k);
      if (act === "todoc") { addToDoc([k]); status("Añadida al documento", "ok"); renderLibList(); renderCiteList(); }
      if (act === "undoc") { delete doc.items[k]; saveDoc(); renderLibList(); renderCiteList(); status("Quitada del documento", "ok"); }
      if (act === "uncol") { S.removeFromCollection(state.libScope.slice(4), [k]); renderLibList(); }
    });
    $("btnExport").onclick = exportScope;
    if ($("btnConvert")) $("btnConvert").onclick = openConvert;
    if ($("btnRecheck")) $("btnRecheck").onclick = recheckRefs;
    if ($("cvBack")) $("cvBack").onclick = function () { conv = null; setView("library"); };
    if ($("cvSafe")) $("cvSafe").onclick = function () { convertNow("safe"); };
    if ($("cvSel")) $("cvSel").onclick = function () { convertNow("selected"); };

    // Formulario
    $("itemForm").addEventListener("submit", submitItemForm);
    $("itemForm").type.addEventListener("change", syncFormType);
    $("itemCancel").onclick = function () { $("itemModal").hidden = true; };
    document.addEventListener("keydown", function (ev) { if (ev.key === "Escape") { $("itemModal").hidden = true; } });

    // Formato: citas en el texto
    $("presets").addEventListener("click", function (ev) {
      var b = ev.target.closest(".preset"); if (!b) return;
      var p = E.PRESETS.filter(function (x) { return x.id === b.getAttribute("data-preset"); })[0];
      setIntext(p.cfg);
    });
    var fineMap = { fMode: "mode", fEnclose: "enclose", fNumSep: "numSep", fDash: "dash", fAyInner: "ayInner", fMultiSep: "multiSep", fEtAl: "etAl", fAnd: "and" };
    Object.keys(fineMap).forEach(function (id) { $(id).onchange = function () { var p = {}; p[fineMap[id]] = this.value; setIntext(p); }; });
    $("fEtAlMin").onchange = function () { setIntext({ etAlMin: parseInt(this.value, 10) }); };
    $("fSup").onchange = function () { setIntext({ sup: this.checked }); };
    $("fCompress").onchange = function () { setIntext({ compress: this.checked }); };
    $("fAuto").onchange = function () { setIntext({ autoFromStyle: this.checked }); };

    // Formato: estilos
    $("styleList").addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-style]"); if (!b) return;
      var id = b.getAttribute("data-style");
      var s = ST.find(id) || (cfg().styleDef && cfg().styleDef.id === id ? B.completeStyle(cfg().styleDef) : null);
      if (s) applyStyle(s);
    });
    $("styleWizard").onclick = function () {
      window.CitadorStyleUI.openWizard({
        library: allItems(),
        onSave: function (s) { var saved = ST.save(s); applyStyle(saved); status("Estilo «" + saved.name + "» creado y aplicado", "ok"); },
        onEdit: function (s) { openStyleEditor(s, true); }
      });
    };
    $("styleEdit").onclick = function () {
      var s = B.clone(currentStyle());
      if (s.builtin) { s.name = s.name + " (copia)"; s.id = ""; delete s.builtin; }
      openStyleEditor(s, !ST.isMine(s.id));
    };
    $("styleDel").onclick = function () {
      var s = currentStyle();
      confirmDlg("Borrar estilo", "<p>Se borra «" + esc(s.name) + "» de tus estilos. Los documentos que lo usan lo conservan.</p>", "Borrar", true).then(function (ok) {
        if (!ok) return;
        ST.remove(s.id);
        renderStyles();
        status("Estilo borrado", "ok");
      });
    };
    $("styleExport").onclick = function () {
      var s = currentStyle();
      var text = ST.toFile(s);
      var fname = norm(s.name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") + ".citador-estilo.json";
      var a = document.createElement("a");
      a.href = download(fname, text, "application/json"); a.download = fname;
      document.body.appendChild(a); a.click(); a.remove();
      status("Estilo exportado: " + fname, "ok");
    };
    $("styleIn").onchange = function () {
      var f = this.files[0]; if (!f) return;
      readFile(f).then(function (text) {
        var s = ST.fromFile(text);
        var saved = ST.save(s);
        applyStyle(saved);
        status("Estilo «" + saved.name + "» importado", "ok");
      }).catch(function (e) { status("No se pudo importar el estilo: " + errMsg(e), "error"); });
      this.value = "";
    };
    function bibOpt(id, key) {
      $(id).onchange = function () { cfg().bib[key] = this.checked; S.setPref("lastConfig", cfg()); saveDoc(); renderBibPreview(); refreshSoon(); };
    }
    bibOpt("bDOI", "includeDOI"); bibOpt("bPMID", "includePMID"); bibOpt("bURL", "includeURL");
    $("bHeading").value = cfg().heading || "Referencias";
    $("bHeading").onchange = function () { cfg().heading = this.value; saveDoc(); };
    $("btnBib").onclick = function () {
      var heading = $("bHeadingOn").checked ? $("bHeading").value.trim() : "";
      adapter.insertBibliography(heading).then(function (r) {
        if (r === "exists") { status("El documento ya tiene bibliografía; te he llevado a ella."); return; }
        return refresh().then(function () { status("Bibliografía insertada", "ok"); });
      }).catch(function (e) { status(errMsg(e), "error"); });
    };
    $("btnUnlink").onclick = function () {
      confirmDlg("Convertir en texto normal",
        "<p>Las citas y la bibliografía dejarán de actualizarse. Hazlo solo en la copia que envíes a la revista.</p><p class='muted'>Puedes deshacerlo justo después con " + (/Mac/.test(navigator.platform) ? "Cmd+Z" : "Ctrl+Z") + ".</p>",
        "Convertir", true).then(function (ok) {
          if (!ok) return;
          adapter.removeCodes().then(function (n) {
            // las citas ya no existen como tales; se conserva la bibliografía (número → srb-id)
            doc.cites = {}; doc.linked = false; saveDoc();
            state.inDoc = {}; state.numbers = {}; state.currentCite = null;
            renderDocStat({ citations: 0 }); renderEditPanel();
            status(n + " elementos convertidos en texto", "ok");
          });
        });
    };
  }

  // ---------------------------------------------------------------------------
  // Arranque
  // ---------------------------------------------------------------------------
  function start(ad) {
    adapter = ad;
    S.readDoc().then(function (d) {
      doc.items = d.items || {};
      doc.cites = d.cites || {};
      doc.bibliography = d.bibliography || [];
      doc.linked = d.linked !== false;
      doc.conversion = d.conversion || null;
      doc.docOnly = d.docOnly || {};
      doc.qcCheck = d.qcCheck || null;
      var last = S.getPref("lastConfig", null);
      var conf = d.config || JSON.parse(JSON.stringify(last || DEFAULT_CONFIG));
      // configuración de la versión 1 (estilos CSL)
      if (conf.style && !conf.styleId) { conf.styleId = "vancouver"; delete conf.style; delete conf.lang; }
      if (!conf.styleId) conf.styleId = DEFAULT_CONFIG.styleId;
      if (conf.styleId !== "vancouver" && !conf.styleDef && !ST.find(conf.styleId)) conf.styleId = "vancouver";
      conf.intext = E.normalizeIntext(conf.intext);
      conf.bib = Object.assign({}, DEFAULT_CONFIG.bib, conf.bib || {});
      doc.config = conf;
      state.citeScope = Object.keys(doc.items).length ? "doc" : "all";
      // lo que entró «solo en el documento» (Buscador sin «guardar en mi biblioteca») no pasa a la biblioteca personal
      var toMerge = {};
      Object.keys(doc.items).forEach(function (k) { if (!(doc.docOnly && doc.docOnly[k])) toMerge[k] = doc.items[k]; });
      var merged = S.mergeFromDocument(toMerge);
      bind();
      if (window.CitadorSync) {
        window.CitadorSync.mount($("acctBox"));
        S.onChange(function (origin) {
          renderUsage();
          if (origin !== "remote") return;
          renderCiteList(); renderLibList();
          if (state.view === "format") renderStyles();
        });
        window.CitadorSync.start();
      }
      renderCiteList();
      adapter.onSelectionChange(checkSelection);
      if (d.migrated) saveDoc();
      return refresh().then(function () {
        if (merged) status(plural(merged, "referencia de este documento añadida", "referencias de este documento añadidas") + " a tu biblioteca", "ok");
      });
    });
    if (!S.lastSaveOk()) status("No se puede guardar la biblioteca en este equipo.", "error");
  }

  function boot() {
    var demo = /[?&]demo=1/.test(location.search);
    if (demo || !window.Office) {
      window.CitadorDemo.setup();
      start(window.CitadorDemo.adapter);
      return;
    }
    Office.onReady(function (info) {
      if (info.host === Office.HostType.Word) {
        if (!Office.context.requirements.isSetSupported("WordApi", "1.3")) {
          status("Esta versión de Word es demasiado antigua. Citador necesita Word 2016 o posterior.", "error", true);
        }
        start(W.adapter);
      } else {
        window.CitadorDemo.setup();
        start(window.CitadorDemo.adapter);
      }
    });
  }

  window.CitadorApp = { refresh: refresh, state: state, doc: doc, insertSelected: insertSelected, applyStyle: applyStyle, setIntext: setIntext };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
