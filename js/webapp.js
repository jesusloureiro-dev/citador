/*
 * Citador — aplicación web (biblioteca sin Word).
 */
(function () {
  "use strict";

  var E = window.CitadorEngine, I = window.CitadorImport, S = window.CitadorStore,
      ST = window.CitadorStyles, B = window.CitadorBib, SY = window.CitadorSync;

  var state = {
    scope: "all", view: "lib", q: "", sort: "recent", selected: {}, detail: null,
    shown: 200, styleId: S.getPref("appStyle", "vancouver"), stylePane: null, pubmed: []
  };

  // ---------------------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------------------
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
  function norm(s) { return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, ""); }
  function plural(n, one, many) { return n.toLocaleString("es-ES") + " " + (n === 1 ? one : many); }
  function debounce(fn, ms) { var t; return function () { var a = arguments, s = this; clearTimeout(t); t = setTimeout(function () { fn.apply(s, a); }, ms); }; }
  function errMsg(e) {
    if (!e) return "Error desconocido.";
    if (e.status === 404) return "No encontrado.";
    if (/Failed to fetch|NetworkError|Load failed/.test(String(e.message || e))) return "Sin conexión con el servidor. Comprueba Internet.";
    return e.message || String(e);
  }
  function runsHtml(runs) {
    return runs.map(function (x) {
      var t = esc(x.t);
      if (x.i) t = "<i>" + t + "</i>"; if (x.b) t = "<b>" + t + "</b>"; if (x.sup) t = "<sup>" + t + "</sup>";
      return t;
    }).join("");
  }

  var statusTimer;
  function status(msg, kind, sticky) {
    var el = $("status");
    el.textContent = msg || "";
    el.className = "status" + (msg ? " is-on" : "") + (kind ? " " + kind : "");
    clearTimeout(statusTimer);
    if (msg && !sticky) statusTimer = setTimeout(function () { el.className = "status"; }, kind === "error" ? 7000 : 3200);
  }

  function showDlg(title, bodyHtml, actions) {
    return new Promise(function (resolve) {
      $("dlgTitle").textContent = title;
      $("dlgBody").innerHTML = bodyHtml;
      var box = $("dlgActions");
      box.innerHTML = "";
      if (!actions.some(function (a) { return a.value === false; })) actions = [{ label: "Cerrar", cls: "secondary", value: null }].concat(actions);
      actions.forEach(function (a) {
        var b = document.createElement("button");
        b.className = a.cls || "secondary";
        b.textContent = a.label;
        b.onclick = function () {
          var r = a.fn ? a.fn() : a.value;
          if (r === false && a.fn) return;
          $("dlg").hidden = true;
          resolve(a.value !== undefined ? a.value : r);
        };
        box.appendChild(b);
      });
      $("dlg").hidden = false;
      var inp = $("dlgBody").querySelector("input");
      if (inp) setTimeout(function () { inp.focus(); inp.select(); }, 30);
    });
  }
  function confirmDlg(title, html, ok, danger) {
    return showDlg(title, html, [{ label: "Cancelar", cls: "secondary", value: false }, { label: ok, cls: danger ? "danger-btn" : "primary", value: true }]);
  }
  function askText(title, label, value) {
    return showDlg(title, "<label class='stack'>" + esc(label) + "<input id='askInput' class='field' value='" + esc(value || "") + "'></label>",
      [{ label: "Cancelar", cls: "secondary", value: false }, { label: "Guardar", cls: "primary", fn: function () { return $("askInput").value.trim() || false; } }])
      .then(function (v) { return typeof v === "string" ? v : null; });
  }
  window.CitadorDialogs = { show: showDlg, confirm: confirmDlg, ask: askText, status: status, errMsg: errMsg };

  function download(name, text, type) {
    var a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: type || "application/octet-stream" }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
  }

  function slug(s) { return norm(s).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "biblioteca"; }

  // ---------------------------------------------------------------------------
  // Datos
  // ---------------------------------------------------------------------------
  function currentCol() {
    if (state.scope.indexOf("col:") !== 0) return null;
    var id = state.scope.slice(4);
    return S.collections().filter(function (c) { return c.id === id; })[0] || null;
  }

  function scopeItems() {
    var all = S.allItems();
    var col = currentCol();
    if (!col) return all;
    var out = {};
    col.keys.forEach(function (k) { if (all[k]) out[k] = all[k]; });
    return out;
  }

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
    var y = E.yearOf(it, ""); if (y) parts.push(y);
    var vol = it.volume ? it.volume + (it.issue ? "(" + it.issue + ")" : "") : "";
    if (vol) parts.push(vol);
    return parts.join(". ");
  }

  function matches(it, q) {
    if (!q) return true;
    var hay = norm([(it.author || []).map(function (a) { return (a.family || a.literal || "") + " " + (a.given || ""); }).join(" "),
      it.title, it["container-title"], it["container-title-short"], E.yearOf(it, ""), it.PMID, it.DOI, it.publisher].join(" "));
    return norm(q).split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; });
  }

  function sortedKeys(items) {
    var keys = Object.keys(items);
    var by = {
      recent: function (a, b) { return (items[b]._added || 0) - (items[a]._added || 0); },
      author: function (a, b) { return norm(authorsShort(items[a])).localeCompare(norm(authorsShort(items[b]))); },
      year: function (a, b) { return String(E.yearOf(items[b], "0")).localeCompare(String(E.yearOf(items[a], "0"))); },
      title: function (a, b) { return norm(items[a].title).localeCompare(norm(items[b].title)); }
    };
    return keys.sort(by[state.sort] || by.recent);
  }

  function visibleKeys() {
    var items = scopeItems();
    var idsMode = state.q && I.looksLikeIdentifiers(state.q);
    return sortedKeys(items).filter(function (k) { return idsMode ? false : matches(items[k], state.q); });
  }

  function selectedKeys() {
    var all = S.allItems();
    return Object.keys(state.selected).filter(function (k) { return all[k]; });
  }

  function previewStyle() { return ST.find(state.styleId) || ST.find("vancouver"); }

  // ---------------------------------------------------------------------------
  // Navegación
  // ---------------------------------------------------------------------------
  var usageTimer = null;
  function renderUsage() {
    clearTimeout(usageTimer);
    usageTimer = setTimeout(function () {
      if (window.CitadorUsage && $("usageBox")) window.CitadorUsage.render($("usageBox"), { S: S, onExport: backup });
    }, 60);
  }

  function renderNav() {
    renderUsage();
    $("cntAll").textContent = Object.keys(S.allItems()).length.toLocaleString("es-ES");
    var cols = S.collections();
    $("colNav").innerHTML = cols.length ? cols.map(function (c) {
      var on = state.view === "lib" && state.scope === "col:" + c.id;
      return "<button class='navitem" + (on ? " is-on" : "") + "' data-scope='col:" + esc(c.id) + "'><span>" + esc(c.name) + "</span><span class='count'>" + c.keys.length + "</span></button>";
    }).join("") : "<p class='muted small navempty'>Agrupa las referencias de cada artículo en un proyecto.</p>";
    Array.prototype.forEach.call(document.querySelectorAll(".side > .navitem"), function (b) {
      var sc = b.getAttribute("data-scope");
      b.classList.toggle("is-on", (state.view === "lib" && sc === state.scope) || (state.view !== "lib" && sc === state.view));
    });
  }

  function setScope(sc) {
    if (sc === "styles" || sc === "account") { state.view = sc; }
    else { state.view = "lib"; state.scope = sc; state.selected = {}; state.shown = 200; }
    $("libView").hidden = state.view !== "lib";
    $("stylesView").hidden = state.view !== "styles";
    $("accountView").hidden = state.view !== "account";
    if (state.view !== "lib") closeDetail();
    renderNav();
    if (state.view === "lib") renderList();
    if (state.view === "styles") renderStyles();
    document.body.classList.remove("navopen");
  }

  // ---------------------------------------------------------------------------
  // Lista
  // ---------------------------------------------------------------------------
  function renderHead() {
    var col = currentCol();
    $("scopeTitle").textContent = col ? col.name : "Toda la biblioteca";
    $("scopeActs").innerHTML = col
      ? "<button class='linkbtn small' data-h='rename'>Cambiar nombre</button><button class='linkbtn small' data-h='share'>Compartir…</button><button class='linkbtn small danger' data-h='delcol'>Borrar proyecto</button>"
      : "<button class='linkbtn small' data-h='share'>Exportar…</button>";
  }

  function renderQuick() {
    var q = state.q.trim(), el = $("quick");
    if (!q) { el.innerHTML = ""; return; }
    if (I.looksLikeIdentifiers(q)) {
      var ids = I.parseIdentifiers(q), n = ids.pmids.length + ids.dois.length;
      el.innerHTML = "<button class='quickbtn primary-soft' id='qImport'>Importar " + (n === 1 ? "esta referencia" : "estas " + n + " referencias") + "</button>";
      $("qImport").onclick = function () { importIds(q).then(function () { $("q").value = ""; state.q = ""; renderList(); }); };
    } else {
      el.innerHTML = "<button class='linkbtn' id='qPm'>Buscar «" + esc(q.length > 50 ? q.slice(0, 50) + "…" : q) + "» en PubMed</button>";
      $("qPm").onclick = function () { openAdd("pubmed"); $("pmQ").value = q; pubmedSearch(); };
    }
  }

  function row(k, it) {
    var sel = !!state.selected[k];
    var on = state.detail === k;
    var q = (it.srb && it.srb.qc) || {};
    return "<li class='ref" + (sel ? " is-sel" : "") + (on ? " is-open" : "") + (q.retracted ? " is-retracted" : q.concern ? " is-concern" : "") + "' data-key='" + k + "' tabindex='0'>" +
      "<label class='rowcheck' title='Seleccionar'><input type='checkbox'" + (sel ? " checked" : "") + " data-sel='" + k + "' aria-label='Seleccionar'></label>" +
      "<div class='refbody'><div class='ref-auth'>" + esc(authorsShort(it)) + "</div>" +
      "<div class='ref-title'>" + esc(it.title || "(sin título)") + "</div>" +
      "<div class='ref-src'>" + esc(sourceLine(it)) + (it.PMID ? " <span class='muted'>PMID " + esc(it.PMID) + "</span>" : it.DOI ? " <span class='muted'>doi " + esc(it.DOI) + "</span>" : "") + "</div>" +
      (q.retracted ? "<div class='qc qc-retracted'>⚠ Retractada" + (q.retractionNote ? ". " + esc(q.retractionNote) : "") + "</div>" : q.concern ? "<div class='qc qc-concern'>⚠ Expresión de preocupación. " + esc(q.concern) + "</div>" : "") + "</div></li>";
  }

  function renderList() {
    renderHead();
    renderQuick();
    var items = S.allItems();
    var keys = visibleKeys();
    var total = Object.keys(scopeItems()).length;
    var html = keys.slice(0, state.shown).map(function (k) { return row(k, items[k]); }).join("");
    if (!total) {
      html = currentCol()
        ? "<li class='empty'><strong>Este proyecto está vacío.</strong><br>Pulsa «Añadir referencias» para importarlas aquí, o selecciónalas en «Toda la biblioteca» y añádelas a este proyecto.</li>"
        : "<li class='empty'><strong>Tu biblioteca está vacía.</strong><br>Pega un PMID o un DOI en el buscador de arriba, o pulsa «Añadir referencias» para importar un archivo de EndNote, Zotero, Mendeley o PubMed.</li>";
    } else if (!keys.length && !(state.q && I.looksLikeIdentifiers(state.q))) {
      html = "<li class='empty'>Nada coincide con «" + esc(state.q) + "».</li>";
    }
    $("list").innerHTML = html;
    $("more").innerHTML = keys.length > state.shown ? "<button class='secondary' id='btnMore'>Mostrar " + Math.min(200, keys.length - state.shown) + " más</button>" : "";
    if ($("btnMore")) $("btnMore").onclick = function () { state.shown += 200; renderList(); };
    renderSelBar(keys);
    renderNav();
  }

  function renderSelBar(keys) {
    keys = keys || visibleKeys();
    var sel = selectedKeys();
    var n = sel.length;
    $("selInfo").textContent = n ? plural(n, "seleccionada", "seleccionadas") : plural(keys.length, "referencia", "referencias");
    $("selActs").hidden = !n;
    var allSel = keys.length && keys.every(function (k) { return state.selected[k]; });
    $("selAll").checked = !!allSel;
    $("selAll").indeterminate = !!n && !allSel;
    var cols = S.collections();
    var col = currentCol();
    $("actToCol").innerHTML = "<option value=''>Añadir a proyecto…</option>" +
      cols.filter(function (c) { return !col || c.id !== col.id; }).map(function (c) { return "<option value='" + esc(c.id) + "'>" + esc(c.name) + "</option>"; }).join("") +
      "<option value='__new'>Nuevo proyecto…</option>";
    $("actFromCol").hidden = !col;
  }

  function toggleSel(k, on) {
    if (on === undefined) on = !state.selected[k];
    if (on) state.selected[k] = true; else delete state.selected[k];
    var li = $("list").querySelector("li[data-key='" + k + "']");
    if (li) { li.classList.toggle("is-sel", on); var cb = li.querySelector("input[type=checkbox]"); if (cb) cb.checked = on; }
    renderSelBar();
  }

  // ---------------------------------------------------------------------------
  // Ficha de referencia
  // ---------------------------------------------------------------------------
  function namesToText(list) {
    return (list || []).map(function (n) { return n.literal ? n.literal : (n.family || "") + (n.given ? ", " + n.given : ""); }).join("\n");
  }
  function textToNames(t) {
    return String(t || "").split(/\n+/).map(function (l) { return l.trim(); }).filter(Boolean).map(function (l) {
      if (l.indexOf(",") < 0 && /\s(of|for|and|de|del|y)\s|group|society|organi|committee|grupo|sociedad|ministerio/i.test(l)) return { literal: l };
      return I.parseName(l);
    }).filter(Boolean);
  }

  var FIELDS = [
    { k: "title", l: "Título", ta: 3 },
    { k: "authors", l: "Autores (uno por línea: Apellido, Nombre)", ta: 4 },
    { k: "container", l: "Revista / libro / sitio web" },
    { k: "containerShort", l: "Abreviatura de la revista", for: "article-journal" },
    { k: "year", l: "Año", half: true }, { k: "volume", l: "Volumen", half: true },
    { k: "issue", l: "Número", half: true }, { k: "page", l: "Páginas", half: true },
    { k: "editors", l: "Editores (uno por línea)", ta: 2, for: "chapter book" },
    { k: "edition", l: "Edición", half: true, for: "book chapter" }, { k: "place", l: "Ciudad", half: true, for: "book chapter report thesis" },
    { k: "publisher", l: "Editorial / institución", for: "book chapter report thesis webpage paper-conference" },
    { k: "DOI", l: "DOI", half: true }, { k: "PMID", l: "PMID", half: true },
    { k: "URL", l: "URL" }
  ];

  function fieldVal(it, k) {
    switch (k) {
      case "authors": return namesToText(it.author);
      case "editors": return namesToText(it.editor);
      case "container": return it["container-title"] || "";
      case "containerShort": return it["container-title-short"] || "";
      case "year": return E.yearOf(it, "");
      case "place": return it["publisher-place"] || "";
      default: return it[k] || "";
    }
  }

  function openDetail(key, isNew) {
    state.detail = key;
    var it = isNew ? { type: "article-journal" } : S.getItem(key);
    if (!it) { closeDetail(); return; }
    var d = $("detail");
    d.hidden = false;
    document.body.classList.add("detailopen");
    var style = previewStyle();
    var pv = isNew ? "" : runsHtml(B.renderItem(it, style, {}));
    var links = [];
    if (it.PMID) links.push("<a href='https://pubmed.ncbi.nlm.nih.gov/" + encodeURIComponent(it.PMID) + "/' target='_blank' rel='noopener'>PubMed</a>");
    if (it.DOI) links.push("<a href='https://doi.org/" + esc(it.DOI) + "' target='_blank' rel='noopener'>Artículo (DOI)</a>");
    if (it.URL) links.push("<a href='" + esc(it.URL) + "' target='_blank' rel='noopener'>Enlace</a>");
    if (!isNew && it.srb && it.srb.id) links.push("<span class='muted' title='ID estable srb-id/1" + (it.srb.idOrigin === "import" ? ", importado" : "") + "'>ID " + esc(it.srb.id) + "</span>");
    var inCols = S.collections().filter(function (c) { return c.keys.indexOf(key) >= 0; });
    d.innerHTML =
      "<div class='dhead'><span class='muted small'>" + (isNew ? "Nueva referencia" : "Referencia") + "</span><button class='linkbtn' id='dClose'>Cerrar</button></div>" +
      (pv ? "<div class='dprev'><div class='muted small'>Así queda en " + esc(style.name) + "</div><p>" + pv + "</p>" +
        (links.length ? "<div class='dlinks'>" + links.join("") + "</div>" : "") + "</div>" : "") +
      (inCols.length ? "<div class='dcols'>" + inCols.map(function (c) { return "<span class='chip'>" + esc(c.name) + "</span>"; }).join("") + "</div>" : "") +
      "<form id='dForm' class='dform' autocomplete='off'>" +
      "<label class='stack'>Tipo<select name='type'>" + B.TYPES.concat([{ id: "article", label: "Preprint / otro" }]).map(function (t) {
        return "<option value='" + t.id + "'" + (t.id === (it.type || "article-journal") ? " selected" : "") + ">" + esc(t.label) + "</option>";
      }).join("") + "</select></label>" +
      "<div class='fgrid'>" + FIELDS.map(function (f) {
        var v = esc(fieldVal(it, f.k));
        var ctrl = f.ta ? "<textarea name='" + f.k + "' rows='" + f.ta + "'>" + v + "</textarea>" : "<input name='" + f.k + "' value='" + v + "'>";
        return "<label class='stack" + (f.half ? " half" : "") + "'" + (f.for ? " data-for='" + f.for + "'" : "") + ">" + esc(f.l) + ctrl + "</label>";
      }).join("") + "</div>" +
      "<div class='row end'>" + (isNew ? "" : "<button type='button' class='linkbtn danger' id='dDel'>Eliminar</button><span class='grow'></span>") +
      "<button type='submit' class='primary'>" + (isNew ? "Añadir a la biblioteca" : "Guardar cambios") + "</button></div></form>";
    var f = $("dForm");
    function syncType() {
      Array.prototype.forEach.call(f.querySelectorAll("[data-for]"), function (el) {
        el.hidden = el.getAttribute("data-for").split(" ").indexOf(f.type.value) < 0;
      });
    }
    f.type.onchange = syncType; syncType();
    f.onsubmit = function (ev) { ev.preventDefault(); saveDetail(key, isNew); };
    $("dClose").onclick = closeDetail;
    if ($("dDel")) $("dDel").onclick = function () { deleteKeys([key]); };
    Array.prototype.forEach.call($("list").querySelectorAll("li.ref"), function (li) { li.classList.toggle("is-open", li.getAttribute("data-key") === key); });
    if (isNew) setTimeout(function () { f.title.focus(); }, 30);
  }

  function closeDetail() {
    state.detail = null;
    $("detail").hidden = true;
    document.body.classList.remove("detailopen");
    Array.prototype.forEach.call($("list").querySelectorAll("li.is-open"), function (li) { li.classList.remove("is-open"); });
  }

  function saveDetail(key, isNew) {
    var f = $("dForm");
    var base = isNew ? {} : JSON.parse(JSON.stringify(S.getItem(key)));
    var it = {};
    ["_added", "abstract", "ISSN", "ISBN", "PMCID", "language", "genre", "accessed", "srb", "note", "event-title", "event-place", "event-date", "keyword"].forEach(function (k) { if (base[k]) it[k] = base[k]; });
    it.type = f.type.value;
    it.title = f.title.value.trim();
    if (!it.title) { f.title.focus(); return; }
    var au = textToNames(f.authors.value); if (au.length) it.author = au;
    var ed = textToNames(f.editors.value); if (ed.length) it.editor = ed;
    function set(k, v) { v = String(v || "").trim(); if (v) it[k] = v; }
    set("container-title", f.container.value);
    set("container-title-short", f.containerShort.value);
    var y = f.year.value.trim();
    if (y) it.issued = /^\d{4}$/.test(y) ? { "date-parts": [[parseInt(y, 10)]] } : (I.parseDate(y) || { literal: y });
    if (base.issued && base.issued["date-parts"] && String(base.issued["date-parts"][0][0]) === y) it.issued = base.issued;
    set("volume", f.volume.value); set("issue", f.issue.value); set("page", f.page.value);
    set("edition", f.edition.value); set("publisher-place", f.place.value); set("publisher", f.publisher.value);
    set("DOI", I.normalizeDOI(f.DOI.value) || f.DOI.value); set("PMID", f.PMID.value); set("URL", f.URL.value);
    if (isNew) {
      var r = S.addItems([it]);
      var col = currentCol();
      if (col && r.keys[0]) S.addToCollection(col.id, r.keys);
      status(r.added ? "Referencia añadida" : "Ya había una referencia igual en tu biblioteca", r.added ? "ok" : "");
      renderList();
      if (r.keys[0]) openDetail(r.keys[0]);
    } else {
      S.putItem(key, it);
      status("Cambios guardados", "ok");
      renderList();
      openDetail(key);
    }
  }

  // ---------------------------------------------------------------------------
  // Acciones sobre la selección
  // ---------------------------------------------------------------------------
  function deleteKeys(keys) {
    var n = keys.length;
    confirmDlg(n === 1 ? "Eliminar referencia" : "Eliminar " + n + " referencias",
      "<p>Se eliminan de tu biblioteca y de todos los proyectos. Los documentos de Word que ya las citan conservan sus datos.</p>",
      "Eliminar", true).then(function (ok) {
        if (!ok) return;
        keys.forEach(function (k) { S.deleteItem(k); delete state.selected[k]; });
        if (keys.indexOf(state.detail) >= 0) closeDetail();
        renderList();
        status(plural(n, "referencia eliminada", "referencias eliminadas"), "ok");
      });
  }

  function exportKeys(keys, name) {
    var all = S.allItems();
    var list = keys.map(function (k) { var c = JSON.parse(JSON.stringify(all[k])); delete c._added; delete c._updated; return c; });
    if (!list.length) { status("No hay referencias para exportar.", "error"); return; }
    showDlg("Exportar " + plural(list.length, "referencia", "referencias"),
      "<p class='hint'>El archivo <strong>.citador</strong> conserva el nombre del proyecto y lo abre cualquier usuario de Citador. RIS sirve para EndNote, Zotero o Mendeley.</p>" +
      "<div class='exportfmt'><label class='check'><input type='radio' name='xf' value='citador' checked> Citador (.citador)</label>" +
      "<label class='check'><input type='radio' name='xf' value='ris'> RIS</label><label class='check'><input type='radio' name='xf' value='json'> CSL-JSON</label></div>",
      [{ label: "Descargar", cls: "primary", fn: function () {
        var f = document.querySelector("input[name=xf]:checked").value;
        if (f === "citador") download(slug(name) + ".citador", JSON.stringify({ format: "citador-library", version: 1, name: name, exported: new Date().toISOString(), items: list }, null, 1), "application/json");
        else if (f === "ris") download(slug(name) + ".ris", I.toRIS(list), "application/x-research-info-systems");
        else download(slug(name) + ".json", I.toCSLJSON(list), "application/json");
        return true;
      } }]);
  }

  function addToColFromSel(id) {
    var keys = selectedKeys();
    if (!keys.length) return;
    var p = id === "__new" ? askText("Nuevo proyecto", "Nombre", "").then(function (name) {
      return name ? S.createCollection(name, []).id : null;
    }) : Promise.resolve(id);
    p.then(function (cid) {
      $("actToCol").value = "";
      if (!cid) return;
      S.addToCollection(cid, keys);
      var c = S.collections().filter(function (x) { return x.id === cid; })[0];
      status(plural(keys.length, "referencia añadida", "referencias añadidas") + " a «" + (c ? c.name : "") + "»", "ok");
      renderList();
    });
  }

  // ---------------------------------------------------------------------------
  // Bibliografía
  // ---------------------------------------------------------------------------
  var bibKeys = [];

  function openBib(keys) {
    bibKeys = keys.slice();
    var opts = ST.builtins().concat(ST.userStyles());
    $("bibStyle").innerHTML = opts.map(function (s) { return "<option value='" + esc(s.id) + "'" + (s.id === state.styleId ? " selected" : "") + ">" + esc(s.name) + "</option>"; }).join("");
    $("bibTitle").textContent = "Bibliografía de " + plural(keys.length, "referencia", "referencias");
    $("bibModal").hidden = false;
    syncBibNum();
    renderBib();
  }

  /** Numerada o no según el estilo elegido. */
  function syncBibNum() {
    var st = ST.find($("bibStyle").value) || previewStyle();
    $("bibNum").checked = !!st.options.label;
  }

  function renderBib() {
    var style = ST.find($("bibStyle").value) || previewStyle();
    var s = B.clone(style);
    var ord = $("bibOrder").value;
    var all = S.allItems();
    var items = {};
    bibKeys.forEach(function (k) { items[k] = all[k]; });
    var ids = bibKeys.slice();
    if (ord === "alpha") s.options.order = "alphabetical";
    if (ord === "list") s.options.order = "appearance";
    if (!$("bibNum").checked) { s.options.label = ""; }
    else if (!s.options.label) s.options.label = "{n}.";
    var bib = B.makeBibliography(s, items, ids, {
      yearSuffix: s.options.order === "alphabetical" && !s.options.label,
      includeDOI: $("bibDOI").checked, includePMID: $("bibPMID").checked, includeURL: false
    });
    $("bibOut").innerHTML = bib.entries.map(function (e) {
      var lab = e.label && e.label[0] ? e.label[0].t : "";
      return "<p class='" + (lab ? "lbl" : s.options.hanging ? "hang" : "") + "'>" + (lab ? "<span class='n'>" + esc(lab) + "</span>" : "") + "<span>" + runsHtml(e.body) + "</span></p>";
    }).join("");
    state.lastBib = bib.entries.map(function (e) {
      var lab = e.label && e.label[0] ? e.label[0].t : "";
      return { lab: lab, runs: e.body };
    });
  }

  function bibHtmlForClipboard() {
    return "<div style=\"font-family:Calibri,Arial,sans-serif;font-size:11pt\">" + (state.lastBib || []).map(function (e) {
      return "<p style=\"margin:0 0 6pt 0\">" + (e.lab ? esc(e.lab) + " " : "") + runsHtml(e.runs) + "</p>";
    }).join("") + "</div>";
  }
  function bibText() {
    return (state.lastBib || []).map(function (e) { return (e.lab ? e.lab + " " : "") + e.runs.map(function (r) { return r.t; }).join(""); }).join("\n");
  }

  function copyRich(html, text) {
    if (navigator.clipboard && window.ClipboardItem && window.isSecureContext) {
      var item = new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) });
      return navigator.clipboard.write([item]).catch(function () { return copyFallback(html); });
    }
    return copyFallback(html);
  }
  function copyFallback(html) {
    var div = document.createElement("div");
    div.contentEditable = "true"; div.style.position = "fixed"; div.style.left = "-9999px";
    div.innerHTML = html;
    document.body.appendChild(div);
    var r = document.createRange(); r.selectNodeContents(div);
    var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    try { document.execCommand("copy"); } catch (e) { /* nada */ }
    s.removeAllRanges(); div.remove();
    return Promise.resolve();
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).catch(function () { return copyFallback(esc(text).replace(/\n/g, "<br>")); });
    return copyFallback(esc(text).replace(/\n/g, "<br>"));
  }

  // ---------------------------------------------------------------------------
  // Importación
  // ---------------------------------------------------------------------------
  function afterImport(r, label) {
    var col = currentCol();
    if (col && r.keys.length) S.addToCollection(col.id, r.keys);
    var msg = [];
    if (r.added) msg.push(plural(r.added, "referencia añadida", "referencias añadidas"));
    if (r.existing) msg.push(r.existing === 1 ? "1 ya estaba" : r.existing + " ya estaban");
    if (label) msg.push(label);
    status((msg.join("; ") || "Nada que importar") + (col && r.keys.length ? " · en «" + col.name + "»" : ""), "ok");
    renderList();
  }

  function importIds(text) {
    var ids = I.parseIdentifiers(text);
    var n = ids.pmids.length + ids.dois.length;
    if (!n) { status("No he encontrado ningún PMID ni DOI.", "error"); return Promise.resolve(); }
    status(n === 1 ? "Buscando la referencia…" : "Buscando " + n + " referencias…", "", true);
    return I.fetchIdentifiers(text).then(function (r) {
      var res = S.addItems(r.items);
      var nRet = r.items.filter(function (it) { return it.srb && it.srb.qc && it.srb.qc.retracted; }).length;
      afterImport(res, (nRet ? "⚠ " + (nRet === 1 ? "1 retractada" : nRet + " retractadas") + (r.missing.length ? "; " : "") : "") + (r.missing.length ? "no encontrado: " + r.missing.join(", ") : ""));
      if (nRet) status($("status").textContent, "error", true);
      if (r.missing.length) status($("status").textContent, "error");
      return res;
    }).catch(function (e) { status("No se pudo importar: " + errMsg(e), "error"); });
  }

  function readFile(file) {
    return new Promise(function (res, rej) {
      var fr = new FileReader();
      fr.onload = function () { res(fr.result); };
      fr.onerror = function () { rej(fr.error); };
      fr.readAsText(file);
    });
  }

  function importFiles(files) {
    var total = { keys: [], added: 0, existing: 0 }, errors = [], created = [];
    status("Leyendo archivos…", "", true);
    return Array.prototype.reduce.call(files, function (p, f) {
      return p.then(function () {
        return readFile(f).then(function (text) {
          var j = null;
          try { j = JSON.parse(text); } catch (e) { j = null; }
          if (j && j.format === "citador-library" && Array.isArray(j.items)) {
            var r0 = S.addItems(j.items);
            if (!currentCol()) { var c = S.createCollection(j.name || f.name.replace(/\.[^.]+$/, ""), r0.keys); created.push(c.name); }
            total.added += r0.added; total.existing += r0.existing; total.keys = total.keys.concat(r0.keys);
            return;
          }
          if (j && j.format === "citador-backup") { return restoreBackup(j).then(function (n) { total.added += n; }); }
          var parsed = I.parseFile(text, f.name);
          var p2 = parsed.format === "ids" ? I.fetchIdentifiers(text).then(function (r) { return r.items; }) : Promise.resolve(parsed.items);
          return p2.then(function (items) {
            var r = S.addItems(items);
            total.added += r.added; total.existing += r.existing; total.keys = total.keys.concat(r.keys);
          });
        }).catch(function (e) { errors.push(f.name + ": " + errMsg(e)); });
      });
    }, Promise.resolve()).then(function () {
      afterImport(total, (created.length ? "proyecto creado: " + created.join(", ") : "") + (errors.length ? " " + errors.join(" ") : ""));
      if (errors.length) status($("status").textContent, "error");
      $("addModal").hidden = true;
    });
  }

  function pubmedSearch() {
    var term = $("pmQ").value.trim();
    if (!term) return;
    var box = $("pmResults");
    box.innerHTML = "<p class='muted'>Buscando…</p>";
    I.searchPubmed(term, 30).then(function (r) {
      state.pubmed = r.items;
      box.innerHTML = "<p class='muted small'>" + r.count.toLocaleString("es-ES") + " resultados" + (r.count > 30 ? " (los 30 más relevantes)" : "") + "</p>" +
        "<ul class='reflist pm'>" + r.items.map(function (it, i) {
          var have = I.identityKeys(it).some(function (ik) { return haveKey(ik); });
          return "<li class='ref'><div class='refbody'><div class='ref-auth'>" + esc(authorsShort(it)) + "</div><div class='ref-title'>" + esc(it.title) +
            "</div><div class='ref-src'>" + esc(sourceLine(it)) + " <span class='muted'>PMID " + esc(it.PMID) + "</span></div></div>" +
            "<button class='secondary small' data-pm='" + i + "'" + (have ? " disabled" : "") + ">" + (have ? "En tu biblioteca" : "Añadir") + "</button></li>";
        }).join("") + "</ul>" + (r.items.length ? "" : "<p class='muted'>Sin resultados.</p>");
    }).catch(function (e) { box.innerHTML = "<p class='error'>" + esc(errMsg(e)) + "</p>"; });
  }

  var keyIndex = null;
  function haveKey(ik) {
    if (!keyIndex) {
      keyIndex = {};
      var all = S.allItems();
      Object.keys(all).forEach(function (k) { I.identityKeys(all[k]).forEach(function (x) { keyIndex[x] = 1; }); });
      setTimeout(function () { keyIndex = null; }, 2000);
    }
    return !!keyIndex[ik];
  }

  function openAdd(tab) {
    var col = currentCol();
    $("addTarget").textContent = col ? "Se añadirán a tu biblioteca y al proyecto «" + col.name + "»." : "Se añadirán a tu biblioteca.";
    $("addModal").hidden = false;
    setAddTab(tab || "ids");
  }
  function setAddTab(t) {
    Array.prototype.forEach.call(document.querySelectorAll("[data-addtab]"), function (b) { b.classList.toggle("is-on", b.getAttribute("data-addtab") === t); });
    Array.prototype.forEach.call(document.querySelectorAll("[data-addpane]"), function (p) { p.hidden = p.getAttribute("data-addpane") !== t; });
    var f = { ids: "idsBox", pubmed: "pmQ" }[t];
    if (f) setTimeout(function () { $(f).focus(); }, 30);
  }

  // ---------------------------------------------------------------------------
  // Copia de seguridad
  // ---------------------------------------------------------------------------
  function backup() {
    var snap = S.snapshot();
    download("citador-copia-" + new Date().toISOString().slice(0, 10) + ".citador",
      JSON.stringify({ format: "citador-backup", version: 1, exported: new Date().toISOString(), library: snap }), "application/json");
  }

  function restoreBackup(j) {
    var merged = window.CitadorMerge.merge(S.snapshot(), j.library);
    var before = Object.keys(S.allItems()).length;
    S.replaceLibrary(merged);
    if (SY.user()) SY.syncNow();
    return Promise.resolve(Object.keys(S.allItems()).length - before);
  }

  // ---------------------------------------------------------------------------
  // Estilos
  // ---------------------------------------------------------------------------
  var SAMPLE = window.CitadorStyleUI.TEST_ITEMS;

  function renderStyles() {
    var mine = ST.userStyles();
    var sel = state.stylePane || state.styleId;
    function item(s, tag) {
      return "<li><button class='stylerow" + (s.id === sel ? " is-on" : "") + "' data-style='" + esc(s.id) + "'><span class='sname'>" + esc(s.name) + "</span><span class='muted'>" +
        (s.id === state.styleId ? "predeterminado" : tag) + "</span></button></li>";
    }
    $("styleList").innerHTML = "<li class='grouplbl'>Incluidos</li>" + ST.builtins().map(function (s) { return item(s, s.options.order === "alphabetical" ? "alfabético" : "numérico"); }).join("") +
      "<li class='grouplbl'>Mis estilos</li>" + (mine.length ? mine.map(function (s) { return item(s, s.createdFrom === "examples" ? "creado con ejemplos" : "propio"); }).join("") : "<li class='muted small pad0'>Aún no has creado ninguno. Prueba «Crear a partir de ejemplos».</li>");
    renderStylePane(sel);
  }

  function renderStylePane(id) {
    var s = ST.find(id) || previewStyle();
    state.stylePane = s.id;
    var mine = ST.isMine(s.id);
    var label = s.options.label || "";
    var pv = SAMPLE.map(function (it, i) {
      return "<p class='pv " + (label ? "label" : "hanging") + "'>" + (label ? "<span class='n'>" + esc(label.replace("{n}", i + 1)) + "</span>" : "") + "<span>" + runsHtml(B.renderItem(it, s, {})) + "</span></p>";
    }).join("");
    $("stylePane").innerHTML = "<h2>" + esc(s.name) + "</h2>" +
      "<ul class='rules'>" + window.CitadorDetect.describe(s).map(function (d) { return "<li>" + esc(d) + "</li>"; }).join("") + "</ul>" +
      "<div class='bibpreview'>" + pv + "</div>" +
      "<div class='row'>" +
      (s.id === state.styleId ? "<span class='muted small'>Es el estilo con el que ves las fichas.</span>" : "<button class='secondary small' data-st='default'>Usar para ver las fichas</button>") +
      "<button class='secondary small' data-st='edit'>" + (mine ? "Editar" : "Copiar y editar") + "</button>" +
      "<button class='linkbtn small' data-st='export'>Exportar</button>" +
      (mine ? "<button class='linkbtn small danger' data-st='delete'>Borrar</button>" : "") + "</div>";
  }

  function editStyle(s, isNew) {
    window.CitadorStyleUI.openEditor(s, {
      isNew: isNew,
      sampleItems: selectedKeys().slice(0, 3).map(function (k) { return S.getItem(k); }),
      onSave: function (st) { var saved = ST.save(st); state.stylePane = saved.id; renderStyles(); status("Estilo «" + saved.name + "» guardado", "ok"); }
    });
  }

  // ---------------------------------------------------------------------------
  // Cuenta
  // ---------------------------------------------------------------------------
  function renderAcctBtn() {
    var u = SY.user(), st = SY.state();
    $("acctLabel").textContent = u ? u.email : "Entrar";
    $("syncDot").className = "syncdot" + (u ? " " + (st.status === "error" ? "err" : st.status === "syncing" ? "busy" : "ok") : "");
    $("btnAcct").title = !SY.configured() ? "Sincronización no activada" : u ? (st.status === "error" ? st.message : "Sincronizada") : "Entra para sincronizar tu biblioteca";
  }

  // ---------------------------------------------------------------------------
  // Eventos
  // ---------------------------------------------------------------------------
  function bind() {
    document.querySelector(".side").addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-scope]"); if (b) setScope(b.getAttribute("data-scope"));
    });
    $("btnNewCol").onclick = function () {
      askText("Nuevo proyecto", "Nombre (p. ej. el título corto del artículo)", "").then(function (name) {
        if (!name) return;
        var c = S.createCollection(name, selectedKeys());
        setScope("col:" + c.id);
      });
    };
    $("scopeActs").addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-h]"); if (!b) return;
      var col = currentCol(), h = b.getAttribute("data-h");
      if (h === "share") exportKeys(Object.keys(scopeItems()), col ? col.name : "Mi biblioteca");
      if (h === "rename" && col) askText("Cambiar nombre", "Nombre", col.name).then(function (n) { if (n) { S.renameCollection(col.id, n); renderList(); } });
      if (h === "delcol" && col) confirmDlg("Borrar proyecto", "<p>Se borra el proyecto «" + esc(col.name) + "». Las referencias siguen en tu biblioteca.</p>", "Borrar", true)
        .then(function (ok) { if (ok) { S.deleteCollection(col.id); setScope("all"); } });
    });

    var q = $("q");
    q.addEventListener("input", debounce(function () {
      state.q = q.value; state.shown = 200;
      if (state.view !== "lib") setScope(state.scope);
      renderList();
    }, 140));
    q.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter") return;
      if (I.looksLikeIdentifiers(q.value)) { ev.preventDefault(); importIds(q.value).then(function () { q.value = ""; state.q = ""; renderList(); }); }
    });
    $("sortSel").onchange = function () { state.sort = this.value; renderList(); };

    $("list").addEventListener("click", function (ev) {
      var cb = ev.target.closest("input[data-sel]");
      if (cb) { toggleSel(cb.getAttribute("data-sel"), cb.checked); return; }
      if (ev.target.closest(".rowcheck")) return;
      var li = ev.target.closest("li.ref"); if (!li) return;
      var k = li.getAttribute("data-key");
      if (ev.shiftKey || ev.metaKey || ev.ctrlKey) { toggleSel(k); return; }
      if (state.detail === k) closeDetail(); else openDetail(k);
    });
    $("list").addEventListener("keydown", function (ev) {
      var li = ev.target.closest("li.ref"); if (!li) return;
      if (ev.key === "Enter") { ev.preventDefault(); openDetail(li.getAttribute("data-key")); }
      if (ev.key === " ") { ev.preventDefault(); toggleSel(li.getAttribute("data-key")); }
    });
    $("selAll").onchange = function () {
      var on = this.checked;
      visibleKeys().forEach(function (k) { if (on) state.selected[k] = true; else delete state.selected[k]; });
      renderList();
    };
    $("actBib").onclick = function () { openBib(selectedKeys()); };
    $("actToCol").onchange = function () { if (this.value) addToColFromSel(this.value); };
    $("actFromCol").onclick = function () {
      var col = currentCol(); if (!col) return;
      var keys = selectedKeys();
      S.removeFromCollection(col.id, keys);
      keys.forEach(function (k) { delete state.selected[k]; });
      status(plural(keys.length, "referencia quitada", "referencias quitadas") + " del proyecto", "ok");
      renderList();
    };
    $("actExport").onclick = function () { var col = currentCol(); exportKeys(selectedKeys(), col ? col.name : "Referencias"); };
    $("actDel").onclick = function () { deleteKeys(selectedKeys()); };

    // añadir
    $("btnAdd").onclick = function () { openAdd("ids"); };
    Array.prototype.forEach.call(document.querySelectorAll("[data-addtab]"), function (b) { b.onclick = function () { setAddTab(b.getAttribute("data-addtab")); }; });
    $("btnImportIds").onclick = function () {
      importIds($("idsBox").value).then(function (r) { if (r) { $("idsBox").value = ""; $("addModal").hidden = true; } });
    };
    $("btnPm").onclick = pubmedSearch;
    $("pmQ").addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); pubmedSearch(); } });
    $("pmResults").addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-pm]"); if (!b) return;
      var r = S.addItems([state.pubmed[parseInt(b.getAttribute("data-pm"), 10)]]);
      var col = currentCol(); if (col) S.addToCollection(col.id, r.keys);
      b.textContent = "Añadida"; b.disabled = true;
      renderList();
    });
    $("fileIn").onchange = function () { if (this.files.length) importFiles(this.files).then(function () { $("fileIn").value = ""; }); };
    var dz = $("dropzone");
    ["dragenter", "dragover"].forEach(function (t) { dz.addEventListener(t, function (ev) { ev.preventDefault(); dz.classList.add("over"); }); });
    ["dragleave", "drop"].forEach(function (t) { dz.addEventListener(t, function () { dz.classList.remove("over"); }); });
    dz.addEventListener("drop", function (ev) { ev.preventDefault(); if (ev.dataTransfer.files.length) importFiles(ev.dataTransfer.files); });
    $("btnManual").onclick = function () { $("addModal").hidden = true; openDetail("__new", true); };
    Array.prototype.forEach.call(document.querySelectorAll("[data-close]"), function (b) { b.onclick = function () { $(b.getAttribute("data-close")).hidden = true; }; });
    document.addEventListener("keydown", function (ev) {
      if (ev.key !== "Escape") return;
      ["addModal", "bibModal", "dlg"].forEach(function (id) { $(id).hidden = true; });
    });

    // bibliografía
    ["bibOrder", "bibDOI", "bibPMID", "bibNum"].forEach(function (id) { $(id).onchange = renderBib; });
    $("bibStyle").onchange = function () { syncBibNum(); renderBib(); };
    $("bibCopy").onclick = function () { copyRich(bibHtmlForClipboard(), bibText()).then(function () { status("Bibliografía copiada. Pégala en Word, Google Docs o un correo.", "ok"); }); };
    $("bibCopyText").onclick = function () { copyText(bibText()).then(function () { status("Bibliografía copiada como texto", "ok"); }); };

    // estilos
    $("styleList").addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-style]"); if (!b) return;
      state.stylePane = b.getAttribute("data-style"); renderStyles();
    });
    $("stylePane").addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-st]"); if (!b) return;
      var s = ST.find(state.stylePane); if (!s) return;
      var a = b.getAttribute("data-st");
      if (a === "default") { state.styleId = s.id; S.setPref("appStyle", s.id); renderStyles(); status("Las fichas se mostrarán en " + s.name, "ok"); }
      if (a === "edit") {
        var c = B.clone(s);
        if (!ST.isMine(s.id)) { c.id = ""; c.name = s.name + " (copia)"; delete c.builtin; }
        editStyle(c, !ST.isMine(s.id));
      }
      if (a === "export") download(slug(s.name) + ".citador-estilo.json", ST.toFile(s), "application/json");
      if (a === "delete") confirmDlg("Borrar estilo", "<p>Se borra «" + esc(s.name) + "». Los documentos de Word que lo usan lo conservan.</p>", "Borrar", true).then(function (ok) {
        if (!ok) return;
        ST.remove(s.id);
        if (state.styleId === s.id) { state.styleId = "vancouver"; S.setPref("appStyle", "vancouver"); }
        state.stylePane = state.styleId; renderStyles();
      });
    });
    $("btnWizard").onclick = function () {
      window.CitadorStyleUI.openWizard({
        library: S.allItems(),
        onSave: function (s) { var saved = ST.save(s); state.stylePane = saved.id; renderStyles(); status("Estilo «" + saved.name + "» creado", "ok"); },
        onEdit: function (s) { editStyle(s, true); }
      });
    };
    $("styleIn").onchange = function () {
      var f = this.files[0]; if (!f) return;
      readFile(f).then(function (t) { var s = ST.save(ST.fromFile(t)); state.stylePane = s.id; renderStyles(); status("Estilo «" + s.name + "» importado", "ok"); })
        .catch(function (e) { status("No se pudo importar el estilo: " + errMsg(e), "error"); });
      this.value = "";
    };

    // cuenta
    $("btnAcct").onclick = function () { setScope("account"); };
    $("btnBackup").onclick = backup;
    $("restoreIn").onchange = function () {
      var f = this.files[0]; if (!f) return;
      importFiles([f]);
      this.value = "";
    };

    // menú lateral en móvil
    document.querySelector(".brand").addEventListener("click", function (ev) {
      if (window.innerWidth <= 760) { ev.preventDefault(); document.body.classList.toggle("navopen"); }
    });
  }

  // ---------------------------------------------------------------------------
  // Arranque
  // ---------------------------------------------------------------------------
  function start() {
    bind();
    SY.mount($("acctBox"));
    SY.onState(renderAcctBtn);
    renderAcctBtn();
    S.onChange(function (origin) {
      renderUsage();
      if (origin !== "remote") return;
      if (state.view === "lib") renderList(); else renderNav();
      if (state.view === "styles") renderStyles();
      if (state.detail && state.detail !== "__new") { if (S.getItem(state.detail)) openDetail(state.detail); else closeDetail(); }
    });
    SY.start();
    setScope("all");
    if (!S.lastSaveOk()) status("Este navegador no deja guardar datos. Revisa si estás en una ventana privada.", "error", true);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
  window.CitadorWebApp = { state: state, renderList: renderList, setScope: setScope };
})();
