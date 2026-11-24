/*
 * Citador — asistente para crear estilos a partir de ejemplos y editor de estilos.
 */
(function (root) {
  "use strict";

  var B = root.CitadorBib, D = root.CitadorDetect, E = root.CitadorEngine;

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
  function dlg() { return root.CitadorDialogs; }

  var TEST_ITEMS = [
    { id: "t1", type: "article-journal", title: "Effect of a polypill strategy on cardiovascular outcomes in older adults", author: [{ family: "García-López", given: "Ana María" }, { family: "Smith", given: "John R." }, { family: "Okafor", given: "C." }, { family: "Lindqvist", given: "Eva" }, { family: "Moreau", given: "Jean-Pierre" }, { family: "Ito", given: "Kenji" }, { family: "Novak", given: "Petra" }, { family: "Silva", given: "Rui" }], "container-title": "New England Journal of Medicine", "container-title-short": "N Engl J Med", issued: { "date-parts": [[2022, 9, 1]] }, volume: "387", issue: "11", page: "967-977", DOI: "10.1056/NEJMoa2208275" },
    { id: "t2", type: "article-journal", title: "Single-pill combinations in primary care: a pragmatic trial", author: [{ family: "Chen", given: "Y." }, { family: "Patel", given: "Sunil" }], "container-title": "Journal of Clinical Medicine", "container-title-short": "J Clin Med", issued: { "date-parts": [[2024]] }, volume: "13", page: "e1043", DOI: "10.3390/jcm13041043" },
    { id: "t3", type: "book", title: "Harrison's principles of internal medicine", author: [{ family: "Loscalzo", given: "Joseph" }, { family: "Fauci", given: "Anthony S." }], publisher: "McGraw-Hill", "publisher-place": "New York", issued: { "date-parts": [[2022]] }, edition: "21" },
    { id: "t4", type: "chapter", title: "Hypertensive emergencies", author: [{ family: "Pérez", given: "Ana" }], editor: [{ family: "Gómez", given: "Beatriz" }, { family: "Ruiz", given: "Carlos" }], "container-title": "Manual de urgencias", publisher: "Elsevier", "publisher-place": "Madrid", issued: { "date-parts": [[2021]] }, page: "210-225" },
    { id: "t6", type: "report", title: "Clinical practice guideline for the management of arterial hypertension", author: [{ literal: "European Society of Cardiology" }], publisher: "ESC", "publisher-place": "Sophia Antipolis", issued: { "date-parts": [[2024]] }, URL: "https://www.escardio.org/Guidelines", accessed: { "date-parts": [[2025, 3, 1]] } },
    { id: "t7", type: "paper-conference", title: "Real-world persistence of single-pill combinations", author: [{ family: "Moreno", given: "Lucía" }, { family: "Ito", given: "Kenji" }], "event-title": "34th European Meeting on Hypertension", "event-place": "Berlin", "container-title": "Journal of Hypertension", "container-title-short": "J Hypertens", issued: { "date-parts": [[2025]] }, volume: "43", issue: "Suppl 1", page: "e112" },
    { id: "t5", type: "webpage", title: "Hypertension fact sheet", author: [{ literal: "World Health Organization" }], "container-title": "WHO", issued: { "date-parts": [[2023]] }, URL: "https://www.who.int/news-room/fact-sheets/detail/hypertension", accessed: { "date-parts": [[2025, 3, 1]] } }
  ];

  function runsHtml(runs) {
    return runs.map(function (x) {
      var t = esc(x.t);
      if (x.i) t = "<i>" + t + "</i>"; if (x.b) t = "<b>" + t + "</b>"; if (x.sup) t = "<sup>" + t + "</sup>";
      return t;
    }).join("");
  }

  function renderPreview(style, extra) {
    var items = (extra || []).concat(TEST_ITEMS);
    var label = style.options.label || "";
    return items.map(function (it, i) {
      var runs;
      try { runs = B.renderItem(it, style, {}); } catch (e) { return "<p class='error'>" + esc(e.message) + "</p>"; }
      return "<p class='pv " + (label ? "label" : style.options.hanging ? "hanging" : "") + "'>" +
        (label ? "<span class='n'>" + esc(label.replace("{n}", i + 1)) + "</span>" : "") + "<span>" + runsHtml(runs) + "</span></p>";
    }).join("");
  }

  // ---------------------------------------------------------------------------
  // Pegado con formato -> líneas con cursiva/negrita
  // ---------------------------------------------------------------------------
  var BLOCK = /^(P|DIV|LI|TR|H[1-6]|BLOCKQUOTE|UL|OL|TABLE|TBODY|SECTION|ARTICLE)$/;

  function htmlToLines(html) {
    var d = new DOMParser().parseFromString(html, "text/html");
    var lines = [[]];
    function newLine() { if (lines[lines.length - 1].length) lines.push([]); }
    function walk(node, fmt) {
      if (node.nodeType === 3) {
        var t = node.nodeValue.replace(/[\s ]+/g, " ");
        if (t) lines[lines.length - 1].push({ t: t, i: fmt.i, b: fmt.b });
        return;
      }
      if (node.nodeType !== 1) return;
      var tag = node.tagName;
      if (tag === "STYLE" || tag === "SCRIPT" || tag === "HEAD" || tag === "META" || tag === "TITLE") return;
      if (tag === "BR") { newLine(); return; }
      var st = (node.getAttribute("style") || "").toLowerCase();
      var f = { i: fmt.i, b: fmt.b };
      if (tag === "I" || tag === "EM" || /font-style:\s*italic/.test(st)) f.i = true;
      if (/font-style:\s*normal/.test(st)) f.i = false;
      if (tag === "B" || tag === "STRONG" || /font-weight:\s*(bold|[6-9]00)/.test(st)) f.b = true;
      if (/font-weight:\s*(normal|400)/.test(st)) f.b = false;
      var block = BLOCK.test(tag);
      if (block) newLine();
      for (var c = node.firstChild; c; c = c.nextSibling) walk(c, f);
      if (block) newLine();
    }
    walk(d.body, { i: false, b: false });
    return lines.map(cleanRuns).filter(function (r) { return r.length; });
  }

  function cleanRuns(runs) {
    var out = [];
    runs.forEach(function (r) {
      var last = out[out.length - 1];
      if (last && !!last.i === !!r.i && !!last.b === !!r.b) last.t += r.t; else out.push({ t: r.t, i: !!r.i, b: !!r.b });
    });
    if (out.length) { out[0].t = out[0].t.replace(/^\s+/, ""); out[out.length - 1].t = out[out.length - 1].t.replace(/\s+$/, ""); }
    out = out.filter(function (r) { return r.t; });
    return out;
  }

  function textLines(text) {
    return D.splitExamples(text).map(function (l) { return [{ t: l, i: false, b: false }]; });
  }

  function linesToHtml(lines) {
    return lines.map(function (runs) { return "<div>" + runsHtml(runs) + "</div>"; }).join("");
  }

  function readBox(box) {
    // la caja solo contiene <div> por línea con <i>/<b>, tras limpiar el pegado
    return htmlToLines(box.innerHTML);
  }

  // ---------------------------------------------------------------------------
  // Asistente
  // ---------------------------------------------------------------------------
  var wiz = null;

  /** Tipos de referencia del asistente: una caja de ejemplos por tipo. */
  var WTYPES = [
    { type: "article-journal", label: "Artículos de revista", req: true, net: true,
      ph: "p. ej. Chow CK, Atkins ER, Hillis GS, et al. Initial treatment with a single pill containing quadruple combination… Lancet. 2021;398(10305):1043-52.",
      hint: "Al menos dos. Mejor si alguno tiene muchos autores (para ver dónde corta con «et al.»)." },
    { type: "book", label: "Libros", net: true,
      ph: "p. ej. Kanski JJ, Bowling B. Clinical ophthalmology: a systematic approach. 9th ed. London: Elsevier; 2020." },
    { type: "chapter", label: "Capítulos de libro", net: true,
      ph: "p. ej. Holz FG. Age-related macular degeneration. In: Ryan SJ, Sadda SR, editors. Retina. 6th ed. Philadelphia: Elsevier; 2018. p. 1212-40." },
    { type: "webpage", label: "Páginas web", net: false,
      ph: "p. ej. European Medicines Agency. Eylea: EPAR - product information [Internet]. EMA; 2024 [cited 2026 Mar 3]. Available from: https://www.ema.europa.eu/…" },
    { type: "report", label: "Informes, guías y documentos oficiales", net: false,
      ph: "p. ej. Royal College of Ophthalmologists. Guidelines for the management of neovascular AMD. London: RCOphth; 2022.",
      hint: "Guías clínicas, informes técnicos, documentos de la EMA, la OMS o el Ministerio, fichas técnicas." },
    { type: "paper-conference", label: "Abstracts y comunicaciones a congresos", net: true,
      ph: "p. ej. Pérez A, Gómez B. Secukinumab real-world data in psoriasis. Presented at: 31st EADV Congress; 2022 Sep 7-10; Milan, Italy.",
      hint: "Las fechas del congreso todavía no se reconocen: si el ejemplo las lleva, revisa el resultado." }
  ];
  function wtype(t) { return WTYPES.filter(function (x) { return x.type === t; })[0]; }
  var MAX_EXAMPLES = 40;

  function openWizard(opts) {
    wiz = { opts: opts, lines: [], results: null, style: null, report: null };
    showStep1();
    $("styleModal").hidden = false;
  }

  function close() { $("styleModal").hidden = true; }

  function sheet(html) { $("styleSheet").innerHTML = html; }

  function linesOf(type) { return wiz.lines.filter(function (l) { return l.type === type; }).map(function (l) { return l.runs; }); }

  function showStep1() {
    sheet(
      "<h2>Crear un estilo a partir de ejemplos</h2>" +
      "<label class='stack'>Nombre del estilo<input id='wName' class='field' placeholder='p. ej. Retina' value='" + esc(wiz.name || "") + "'></label>" +
      "<p class='hint'>Pega referencias tal como aparecen en un artículo publicado en la revista, una por línea, cada una en su tipo. Con los artículos basta; los demás tipos son opcionales, pero si la revista cita libros, webs o guías, pon uno o dos de cada uno. Si las copias desde la web de la revista o desde Word se conservan cursivas y negritas.</p>" +
      WTYPES.map(function (t, i) {
        var n = linesOf(t.type).length;
        return "<details class='wtype'" + (t.req || n ? " open" : "") + " data-wt='" + t.type + "'><summary>" + esc(t.label) + (t.req ? "" : " <span class='muted'>(opcional)</span>") +
          " <span class='count' id='wCount" + i + "'>" + (n ? n : "") + "</span></summary>" +
          "<div class='pastebox' contenteditable='true' data-ph='" + esc(t.ph) + "' id='wBox" + i + "'></div>" +
          (t.hint ? "<span class='hint'>" + esc(t.hint) + "</span>" : "") + "</details>";
      }).join("") +
      "<label class='stack'>Cómo aparecen las citas en el texto<input id='wCite' class='field' placeholder='…en pacientes tratados.¹,³⁻⁵   o   …tratados [1,3-5].   o   (Smith et al., 2020)' value='" + esc(wiz.cite || "") + "'></label>" +
      "<span class='hint'>Copia también la palabra y el punto o la coma que tiene al lado: así Citador sabe si la cita va antes o después de la puntuación.</span>" +
      "<label class='check'><input type='checkbox' id='wSup'" + (wiz.sup ? " checked" : "") + "> Los números van en superíndice</label>" +
      "<div class='row end'><button class='secondary' id='wCancel'>Cancelar</button><button class='primary' id='wGo'>Analizar ejemplos</button></div>"
    );
    WTYPES.forEach(function (t, i) {
      var box = $("wBox" + i);
      var ls = linesOf(t.type);
      if (ls.length) box.innerHTML = linesToHtml(ls);
      box.addEventListener("paste", function (ev) {
        ev.preventDefault();
        var cd = ev.clipboardData || window.clipboardData;
        var html = cd.getData("text/html"), text = cd.getData("text/plain");
        var lines = html ? htmlToLines(html) : textLines(text);
        var existing = box.innerText.trim() ? readBox(box) : [];
        box.innerHTML = linesToHtml(existing.concat(lines));
        $("wCount" + i).textContent = readBox(box).length || "";
      });
      box.addEventListener("input", function () { $("wCount" + i).textContent = box.innerText.trim() ? readBox(box).length : ""; });
    });
    $("wCancel").onclick = close;
    $("wGo").onclick = function () {
      wiz.name = $("wName").value.trim();
      wiz.cite = $("wCite").value.trim();
      wiz.sup = $("wSup").checked;
      wiz.lines = [];
      WTYPES.forEach(function (t, i) {
        var box = $("wBox" + i);
        if (!box.innerText.trim()) return;
        readBox(box).forEach(function (runs) { wiz.lines.push({ type: t.type, runs: runs }); });
      });
      if (linesOf("article-journal").length < 2) { dlg().status("Pega al menos dos artículos de revista, uno por línea.", "error"); return; }
      if (wiz.lines.length > MAX_EXAMPLES) { dlg().status("Como mucho " + MAX_EXAMPLES + " ejemplos en total.", "error"); return; }
      wiz.manual = null;
      showStep2();
    };
    setTimeout(function () { $("wBox0").focus(); }, 30);
  }

  /** Busca cada ejemplo: en tu biblioteca y, para artículos, libros, capítulos y abstracts, por DOI y en Crossref. */
  function showStep2() {
    var lines = wiz.lines;
    sheet(
      "<h2>Identificando los ejemplos</h2>" +
      "<p class='hint'>Busco cada referencia en tu biblioteca y, si no está, por su DOI o en Crossref, para saber qué dato es cada parte. Las páginas web y las guías no suelen estar: sus datos los revisarás en el paso siguiente.</p>" +
      "<ul class='idlist' id='wIds'>" + lines.map(function (l, i) {
        var t = B.textOf(l.runs);
        return "<li id='wId" + i + "'><span class='st'>…</span><span class='tx'><span class='muted'>" + esc(wtype(l.type).label.split(" ")[0]) + " · </span>" + esc(t.length > 100 ? t.slice(0, 98) + "…" : t) + "</span></li>";
      }).join("") + "</ul>" +
      "<div class='row end'><button class='secondary' id='wBack'>Volver</button></div>"
    );
    $("wBack").onclick = showStep1;
    var results = [];
    function mark(i, r) {
      var li = $("wId" + i); if (!li) return;
      li.className = r.item ? "ok" : "ko";
      li.querySelector(".st").textContent = r.item ? "✓" : "✎";
      li.title = r.item ? "Encontrada en " + r.source : r.error ? "Sin conexión" : "No encontrada: revisarás sus datos";
    }
    lines.reduce(function (p, l, i) {
      return p.then(function () {
        var text = B.textOf(l.runs);
        var lib = D.matchLibrary(D.stripLabel(text).text, wiz.opts.library || {});
        if (lib) { results[i] = { item: lib, source: "biblioteca" }; mark(i, results[i]); return; }
        if (!wtype(l.type).net) { results[i] = { item: null }; mark(i, results[i]); return; }
        return D.identify([text], {}, null).then(function (rs) {
          var r = rs[0] || { item: null };
          if (r.item) { r.item = JSON.parse(JSON.stringify(r.item)); r.item.type = l.type; }   // el tipo lo dice la caja
          results[i] = r; mark(i, r);
        });
      });
    }, Promise.resolve()).then(function () {
      wiz.results = results;
      var missing = results.map(function (r, i) { return r.item ? -1 : i; }).filter(function (i) { return i >= 0; });
      var arts = results.filter(function (r, i) { return r.item && lines[i].type === "article-journal"; }).length;
      if (!arts && results.some(function (r) { return r.error; })) {
        $("wIds").insertAdjacentHTML("afterend", "<p class='warn'>No hay conexión con Crossref. Conéctate a Internet o importa antes esos artículos en tu biblioteca (por PMID o DOI) y vuelve a intentarlo.</p>");
        return;
      }
      if (missing.length) showStepFields(missing); else analyze();
    });
  }

  // Datos que se piden de cada tipo cuando el ejemplo no se encuentra
  var WFIELDS = {
    authors: { l: "Autores o institución", ph: "Como en el ejemplo: «Kanski JJ, Bowling B» o «European Medicines Agency»" },
    title: { l: "Título" }, year: { l: "Año" }, container: { l: "Revista" }, editors: { l: "Editores", ph: "Como en el ejemplo: «Ryan SJ, Sadda SR»" },
    edition: { l: "Edición (número)" }, place: { l: "Ciudad" }, publisher: { l: "Editorial o institución que publica" },
    volume: { l: "Volumen" }, issue: { l: "Número" }, page: { l: "Páginas" }, doi: { l: "DOI" }, url: { l: "URL" },
    accessed: { l: "Fecha de consulta", ph: "En cualquier formato: 2026-03-03, 3 de marzo de 2026…" }, event: { l: "Congreso" }, eventplace: { l: "Lugar del congreso" }
  };
  var WBYTYPE = {
    "article-journal": ["authors", "title", "container", "year", "volume", "issue", "page", "doi"],
    "book": ["authors", "title", "edition", "place", "publisher", "year", "doi"],
    "chapter": ["authors", "title", "editors", "container", "edition", "place", "publisher", "year", "page"],
    "webpage": ["authors", "title", "container", "year", "url", "accessed"],
    "report": ["authors", "title", "place", "publisher", "year", "url", "accessed"],
    "paper-conference": ["authors", "title", "event", "eventplace", "container", "year", "volume", "issue", "page"]
  };
  var CONTAINER_LABEL = { chapter: "Título del libro", webpage: "Nombre del sitio web", "paper-conference": "Revista o libro de abstracts (si aparece)" };

  function namesToText(ns) {
    return (ns || []).map(function (n) { return n.literal || (n.family + (n.given ? " " + n.given.replace(/[.\s]/g, "") : "")); }).join(", ");
  }
  function fieldValueOf(it, f) {
    switch (f) {
      case "authors": return namesToText(it.author);
      case "editors": return namesToText(it.editor);
      case "year": return B.yearValue(it) || "";
      case "container": return it["container-title"] || "";
      case "place": return it["publisher-place"] || "";
      case "accessed": var a = it.accessed && it.accessed["date-parts"] && it.accessed["date-parts"][0]; return a ? B.formatDate(a, "iso") : "";
      case "event": return it["event-title"] || "";
      case "eventplace": return it["event-place"] || "";
      case "doi": return it.DOI || "";
      case "url": return it.URL || "";
      default: return it[f] || "";
    }
  }
  function itemFromFields(type, v) {
    var it = { type: type };
    if (v.authors) it.author = D.parseNamesText(v.authors);
    if (v.editors) it.editor = D.parseNamesText(v.editors);
    if (v.title) it.title = v.title;
    if (v.year && /\d{4}/.test(v.year)) it.issued = { "date-parts": [[parseInt(/\d{4}/.exec(v.year)[0], 10)]] };
    if (v.container) it["container-title"] = v.container;
    if (v.edition) it.edition = v.edition;
    if (v.place) it["publisher-place"] = v.place;
    if (v.publisher) it.publisher = v.publisher;
    if (v.volume) it.volume = v.volume;
    if (v.issue) it.issue = v.issue;
    if (v.page) it.page = v.page;
    if (v.doi) it.DOI = v.doi;
    if (v.url) it.URL = v.url;
    if (v.accessed) { var d = D.parseDateText(v.accessed); if (d) it.accessed = { "date-parts": [d] }; }
    if (v.event) it["event-title"] = v.event;
    if (v.eventplace) it["event-place"] = v.eventplace;
    return it;
  }

  /** Los ejemplos que no se han encontrado: sus datos, leídos del propio ejemplo, para que la persona los revise. */
  function showStepFields(missing) {
    wiz.manual = wiz.manual || {};
    sheet(
      "<h2>Revisa los datos de estos ejemplos</h2>" +
      "<p class='hint'>No los he encontrado en tu biblioteca ni en Crossref (es lo normal en páginas web y guías). He leído sus datos del propio ejemplo: corrige lo que esté mal y deja vacío lo que no aparezca. Copia cada dato <b>tal como está escrito en el ejemplo</b>.</p>" +
      missing.map(function (i) {
        var l = wiz.lines[i], text = B.textOf(l.runs);
        var guess = wiz.manual[i] || D.guessItem(text, l.type);
        return "<fieldset class='wfields' data-i='" + i + "'><legend>" + esc(wtype(l.type).label) + "</legend>" +
          "<p class='wex'>" + runsHtml(l.runs) + "</p>" +
          WBYTYPE[l.type].map(function (f) {
            var lab = f === "container" ? (CONTAINER_LABEL[l.type] || WFIELDS[f].l) : WFIELDS[f].l;
            return "<label class='stack small'>" + esc(lab) + "<input class='field' data-f='" + f + "' value='" + esc(fieldValueOf(guess, f)) + "'" + (WFIELDS[f].ph ? " placeholder='" + esc(WFIELDS[f].ph) + "'" : "") + "></label>";
          }).join("") +
          "<label class='check'><input type='checkbox' data-skip> No usar este ejemplo</label></fieldset>";
      }).join("") +
      "<div class='row end'><button class='secondary' id='wBack3'>Volver</button><button class='primary' id='wGo3'>Continuar</button></div>"
    );
    $("wBack3").onclick = showStep1;
    $("wGo3").onclick = function () {
      Array.prototype.forEach.call(document.querySelectorAll(".wfields"), function (fs) {
        var i = +fs.dataset.i, l = wiz.lines[i], v = {};
        Array.prototype.forEach.call(fs.querySelectorAll("[data-f]"), function (inp) { v[inp.dataset.f] = inp.value.trim(); });
        var it = itemFromFields(l.type, v);
        wiz.manual[i] = it;
        wiz.results[i] = fs.querySelector("[data-skip]").checked || !it.title ? { item: null, skipped: true } : { item: it, source: "a mano" };
      });
      analyze();
    };
  }

  function analyze() {
    var lines = wiz.lines;
    var citation = D.parseIntext(wiz.cite, wiz.sup) || { mode: "number", enclose: "brackets", sup: wiz.sup };
    citation = E.normalizeIntext(citation);
    var pairs = lines.map(function (l, i) { return { text: B.textOf(l.runs), runs: l.runs, item: wiz.results[i] && wiz.results[i].item }; });
    var r = D.inferStyle(pairs, citation, wiz.name || "Mi estilo");
    if (!r.style) { dlg().status(r.report.error, "error"); return; }
    wiz.style = r.style;
    wiz.report = r.report;
    showResult();
  }

  function showResult() {
    var s = wiz.style, rep = wiz.report;
    var bad = rep.checks.filter(function (c) { return !c.ok; });
    var ci = E.computeCitations([{ cid: "a", ids: ["t1", "t2", "t3"] }], { t1: TEST_ITEMS[0], t2: TEST_ITEMS[1], t3: TEST_ITEMS[2] }, s.citation, ["t1", "t2", "t3"], {}).citations[0];
    sheet(
      "<h2>Estilo detectado</h2>" +
      "<label class='stack'>Nombre<input id='wName2' class='field' value='" + esc(s.name) + "'></label>" +
      "<div class='verdict " + (bad.length ? "partial" : "full") + "'><strong>" + rep.exact + " de " + rep.analyzed + "</strong> ejemplos reproducidos exactamente" +
      (rep.skipped.length ? "<span class='muted'> · " + rep.skipped.length + " sin identificar</span>" : "") + "</div>" +
      "<ul class='rules'>" + D.describe(s).map(function (d) { return "<li>" + esc(d) + "</li>"; }).join("") +
      "<li>Citas en el texto como «" + citeInContext(ci.runs, s.citation) + "»</li></ul>" +
      (rep.notes.length ? rep.notes.map(function (n) { return "<p class='warn'>" + esc(n) + "</p>"; }).join("") : "") +
      (bad.length ? "<details class='diffs'><summary>Ver los que no coinciden (" + bad.length + ")</summary>" + bad.map(function (c) {
        return "<div class='diff'><div><span class='muted'>Ejemplo " + (c.index + 1) + (wtype(c.type) ? " · " + esc(wtype(c.type).label) : "") + "</span> " + esc(c.original) + "</div><div><span class='muted'>Citador</span> " + diffHtml(c.original, c.rendered) + "</div></div>";
      }).join("") + "<p class='hint'>Suele deberse a diferencias en los datos (por ejemplo, la revista escrita completa en un ejemplo y abreviada en otro), no al estilo.</p></details>" : "") +
      "<div class='stack'><span>Así quedarían otras referencias</span><div class='bibpreview'>" + renderPreview(s) + "</div></div>" +
      "<div class='row end'><button class='secondary' id='wBack2'>Volver</button><button class='secondary' id='wEdit'>Ajustar en el editor</button><button class='primary' id='wSave'>Guardar y aplicar</button></div>"
    );
    $("wBack2").onclick = showStep1;
    $("wEdit").onclick = function () { s.name = $("wName2").value.trim() || s.name; close(); wiz.opts.onEdit(s); };
    $("wSave").onclick = function () { s.name = $("wName2").value.trim() || s.name; close(); wiz.opts.onSave(s); };
  }

  function citeInContext(runs, c) {
    var r = E.punctuate("…tratados", ".", c);
    var sup = runs.length === 1 && runs[0].sup;
    if (!r) return "…tratados" + (sup ? "" : " ") + runsHtml(runs) + ".";
    return esc(r.before) + runsHtml(runs) + esc(r.after);
  }

  /** Resalta en `b` lo que difiere de `a` (por palabras). */
  function diffHtml(a, b) {
    var A = a.split(/(\s+)/), Bw = b.split(/(\s+)/);
    var setA = {};
    A.forEach(function (w) { setA[w] = (setA[w] || 0) + 1; });
    return Bw.map(function (w) {
      if (/^\s+$/.test(w)) return w;
      if (setA[w]) { setA[w]--; return esc(w); }
      return "<mark>" + esc(w) + "</mark>";
    }).join("");
  }

  // ---------------------------------------------------------------------------
  // Editor
  // ---------------------------------------------------------------------------
  var ed = null;

  var NAME_FORMS = [
    { v: "family-initials", l: "Apellido + iniciales" },
    { v: "family-given", l: "Apellido + nombre" },
    { v: "initials-family", l: "Iniciales + apellido" },
    { v: "given-family", l: "Nombre + apellido" }
  ];
  var INITIALS = [
    { v: "11", l: "A. M." }, { v: "10", l: "A.M." }, { v: "00", l: "AM" }, { v: "01", l: "A M" }
  ];

  function openEditor(style, opts) {
    ed = { style: B.completeStyle(style), opts: opts || {}, type: "article-journal" };
    if (!ed.style.name) ed.style.name = "Mi estilo";
    drawEditor();
    $("styleModal").hidden = false;
  }

  function sel(id, list, value) {
    return "<select id='" + id + "'>" + list.map(function (o) { return "<option value='" + esc(o.v) + "'" + (String(o.v) === String(value) ? " selected" : "") + ">" + esc(o.l) + "</option>"; }).join("") + "</select>";
  }

  function drawEditor() {
    var s = ed.style, n = s.names, o = s.options;
    var types = B.TYPES.map(function (t) { return { v: t.id, l: t.label + (s.templates[t.id] ? "" : " (automática)") }; });
    sheet(
      "<h2>" + (ed.opts.isNew ? "Nuevo estilo" : "Editar estilo") + "</h2>" +
      "<label class='stack'>Nombre<input id='eName' class='field' value='" + esc(s.name) + "'></label>" +
      "<div class='bibpreview edprev' id='ePrev'></div>" +
      "<details open class='edsec'><summary>Autores</summary><div class='grid2'>" +
      "<label>Formato" + sel("eForm", NAME_FORMS, n.form) + "</label>" +
      "<label>Iniciales" + sel("eInit", INITIALS, (n.initPeriod ? "1" : "0") + (n.initSpace ? "1" : "0")) + "</label>" +
      "<label>Entre apellido e iniciales" + sel("eSortSep", [{ v: ", ", l: "García, A." }, { v: " ", l: "García A." }], n.sortSep) + "</label>" +
      "<label>Entre autores<input id='eDelim' class='mono' value='" + esc(n.delim) + "'></label>" +
      "<label>Antes del último<input id='eLast' class='mono' value='" + esc(n.last) + "'></label>" +
      "<label>Texto «et al.»<input id='eEtAl' class='mono' value='" + esc(n.etAl) + "'></label>" +
      "<label>Todos los autores hasta<input id='eMax' type='number' min='1' max='100' value='" + n.max + "'></label>" +
      "<label>Si hay más, mostrar<input id='eFirst' type='number' min='1' max='100' value='" + n.first + "'></label>" +
      "</div><label class='check'><input type='checkbox' id='eUpper'" + (n.upper ? " checked" : "") + "> Apellidos en mayúsculas</label></details>" +
      "<details class='edsec'><summary>Lista y detalles</summary><div class='grid2'>" +
      "<label>Numeración<input id='eLabel' class='mono' value='" + esc(o.label || "") + "' placeholder='{n}.'></label>" +
      "<label>Orden" + sel("eOrder", [{ v: "appearance", l: "Orden de aparición" }, { v: "alphabetical", l: "Alfabético" }], o.order) + "</label>" +
      "<label>Revista" + sel("eJournal", [{ v: "short", l: "Abreviada" }, { v: "full", l: "Nombre completo" }, { v: "as-is", l: "Como esté en los datos" }], o.journalForm) + "</label>" +
      "<label>Título" + sel("eCase", [{ v: "as-is", l: "Como esté en los datos" }, { v: "sentence", l: "Tipo oración" }, { v: "title", l: "Tipo Título" }], o.titleCase) + "</label>" +
      "<label>Páginas" + sel("ePages", [{ v: "full", l: "1995-2008" }, { v: "minimal", l: "1995-8" }, { v: "first", l: "Solo la primera" }], o.pageFormat) + "</label>" +
      "<label>Guion de páginas" + sel("eDash", [{ v: "-", l: "- guion" }, { v: "–", l: "– semirraya" }], o.pageDash) + "</label>" +
      "<label>Fecha de consulta (webs)" + sel("eAcc", (B.DATE_FORMS || []).map(function (d) { return { v: d.id, l: d.label }; }), o.accessedForm || "ymd-abbr") + "</label>" +
      "<label>DOI<input id='eDoi' class='mono' value='" + esc(o.doiForm) + "'></label>" +
      "<label>Final de cada referencia<input id='eEnd' class='mono' value='" + esc(o.end) + "'></label>" +
      "</div><label class='check'><input type='checkbox' id='eHanging'" + (o.hanging ? " checked" : "") + "> Sangría francesa (sin números)</label>" +
      "<p class='hint'>{n} es el número de la referencia y {doi} el DOI. Los espacios cuentan.</p></details>" +
      "<details open class='edsec'><summary>Orden de los datos</summary>" +
      "<label class='stack'>Tipo de referencia" + sel("eType", types, ed.type) + "</label>" +
      "<div class='tplhead'><span>Antes</span><span>Dato</span><span>Después</span><span>Formato</span></div>" +
      "<ul class='tpl' id='eTpl'></ul>" +
      "<button class='linkbtn' id='eAdd'>Añadir un dato</button></details>" +
      "<div class='row end'><button class='secondary' id='eCancel'>Cancelar</button><button class='primary' id='eSave'>Guardar estilo</button></div>"
    );
    drawTemplate();
    bindEditor();
    updatePreview();
  }

  function fieldOptions(value, withNone) {
    var list = (withNone ? [{ id: "", label: "Si falta: nada" }] : []).concat(B.FIELDS);
    return list.map(function (f) {
      var lbl = withNone && f.id ? "Si falta: " + f.label.toLowerCase() : f.label;
      return "<option value='" + f.id + "'" + (f.id === value ? " selected" : "") + ">" + esc(lbl) + "</option>";
    }).join("");
  }

  function currentTpl() {
    var s = ed.style;
    if (!s.templates[ed.type]) s.templates[ed.type] = B.clone(B.templateFor(B.completeStyle(s), ed.type) || []);
    return s.templates[ed.type];
  }

  function drawTemplate() {
    var tpl = currentTpl();
    $("eTpl").innerHTML = tpl.map(function (e, i) {
      return "<li data-i='" + i + "'>" +
        "<input class='mono pre' value='" + esc(e.pre || "") + "' aria-label='Texto antes'>" +
        "<span class='fld'><select class='f'>" + fieldOptions(e.f) + "</select>" +
        "<select class='alt' title='Si falta, usar…'>" + fieldOptions(e.alt || "", true) + "</select></span>" +
        "<input class='mono suf' value='" + esc(e.suf || "") + "' aria-label='Texto después'>" +
        "<span class='fmt'><label title='Cursiva'><input type='checkbox' class='it'" + (e.i ? " checked" : "") + "><i>K</i></label>" +
        "<label title='Negrita'><input type='checkbox' class='bo'" + (e.b ? " checked" : "") + "><b>N</b></label>" +
        "<button class='mv' data-d='-1' title='Subir'>↑</button><button class='mv' data-d='1' title='Bajar'>↓</button><button class='rm' title='Quitar'>×</button></span></li>";
    }).join("");
  }

  function readEditor() {
    var s = ed.style, n = s.names, o = s.options;
    s.name = $("eName").value.trim() || s.name;
    n.form = $("eForm").value;
    var ini = $("eInit").value; n.initPeriod = ini.charAt(0) === "1"; n.initSpace = ini.charAt(1) === "1";
    n.sortSep = $("eSortSep").value; n.delim = $("eDelim").value; n.last = $("eLast").value; n.etAl = $("eEtAl").value;
    n.max = Math.max(1, parseInt($("eMax").value, 10) || 6); n.first = Math.max(1, Math.min(n.max, parseInt($("eFirst").value, 10) || 3));
    n.upper = $("eUpper").checked;
    o.label = $("eLabel").value; o.order = $("eOrder").value; o.journalForm = $("eJournal").value; o.titleCase = $("eCase").value;
    o.pageFormat = $("ePages").value; o.pageDash = $("eDash").value; if ($("eAcc")) o.accessedForm = $("eAcc").value; o.doiForm = $("eDoi").value || "doi:{doi}"; o.end = $("eEnd").value;
    o.hanging = $("eHanging").checked;
    var tpl = currentTpl();
    Array.prototype.forEach.call($("eTpl").children, function (li) {
      var e = tpl[parseInt(li.getAttribute("data-i"), 10)];
      e.pre = li.querySelector(".pre").value; e.suf = li.querySelector(".suf").value;
      e.f = li.querySelector(".f").value; var alt = li.querySelector(".alt").value; if (alt) e.alt = alt; else delete e.alt;
      e.i = li.querySelector(".it").checked; e.b = li.querySelector(".bo").checked;
    });
  }

  function updatePreview() {
    try { readEditor(); } catch (e) { /* formulario a medias */ }
    $("ePrev").innerHTML = renderPreview(ed.style, ed.opts.sampleItems);
  }

  function bindEditor() {
    var sheetEl = $("styleSheet");
    sheetEl.oninput = function () { updatePreview(); };
    sheetEl.onchange = function (ev) {
      if (ev.target.id === "eType") { readEditor(); ed.type = ev.target.value; drawTemplate(); }
      updatePreview();
    };
    $("eTpl").onclick = function (ev) {
      var b = ev.target.closest("button"); if (!b) return;
      readEditor();
      var tpl = currentTpl(), i = parseInt(b.closest("li").getAttribute("data-i"), 10);
      if (b.classList.contains("rm")) tpl.splice(i, 1);
      if (b.classList.contains("mv")) {
        var j = i + parseInt(b.getAttribute("data-d"), 10);
        if (j >= 0 && j < tpl.length) { var t = tpl[i]; tpl[i] = tpl[j]; tpl[j] = t; }
      }
      drawTemplate(); updatePreview();
    };
    $("eAdd").onclick = function () { readEditor(); currentTpl().push({ f: "doi", pre: ". ", suf: "" }); drawTemplate(); updatePreview(); };
    $("eCancel").onclick = close;
    $("eSave").onclick = function () {
      readEditor();
      sheetEl.oninput = null; sheetEl.onchange = null;
      close();
      ed.opts.onSave(ed.style);
    };
  }

  root.CitadorStyleUI = { openWizard: openWizard, openEditor: openEditor, htmlToLines: htmlToLines, TEST_ITEMS: TEST_ITEMS };
})(window);
