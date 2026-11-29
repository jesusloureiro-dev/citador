/*
 * Citador — convertir las citas de otro gestor (EndNote, Mendeley, Zotero o escritas a mano)
 * en citas del Citador.
 *
 * Entrada: el texto del documento (OOXML de Word) y la biblioteca del manuscrito
 * (normalmente el .citador que exporta el buscador de referencias, donde cada referencia
 * lleva srb.source.manuscriptRef = su número en el manuscrito y srb.source.original = cómo
 * estaba escrita).
 *
 * Reconoce:
 *   - citas numéricas: [1], [1-3, 5], (1,2) y superíndices (¹ o texto con formato superíndice)
 *   - citas autor-año entre paréntesis: (Smith, 2020), (Smith et al., 2020; Lee & Wong 2019a)
 * y la lista de referencias del final.
 *
 * No toca Word: devuelve un plan (qué rangos convertir y con qué referencias) que aplica
 * el adaptador (word.js o demo.js). Así se puede probar en Node.
 */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------------------
  // Utilidades
  // ---------------------------------------------------------------------------
  function norm(s) {
    return String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "")
      .toLowerCase().replace(/[‐-―]/g, "-");
  }
  function normWords(s) { return norm(s).replace(/[^a-z0-9]+/g, " ").trim(); }
  function decodeXml(s) {
    return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'")
      .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(parseInt(d, 10)); })
      .replace(/&amp;/g, "&");
  }
  var SUPMAP = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-", "˒": "," };

  // ---------------------------------------------------------------------------
  // 1. Leer los párrafos del OOXML (texto, formato de cada tramo y estilo)
  // ---------------------------------------------------------------------------
  /**
   * Devuelve {paragraphs, notes, fields}.
   * paragraphs: [{text, runs:[{t, i, b, sup}], style, inTable, numbered}] en el orden de body.paragraphs de Word.
   * notes: notas al pie [{id, paragraphs:[…]}] en el orden de footnotes.xml (sin los separadores).
   * Acepta document.xml (y, aparte, footnotes.xml) o el paquete plano que devuelve body.getOoxml().
   * Se saltan cuadros de texto, alternativas de compatibilidad, texto borrado y códigos de campo.
   * fields: campos de otros gestores que siguen vivos (ADDIN EN.CITE, ZOTERO_ITEM, CSL_CITATION…).
   */
  function parseParagraphs(xml, footnotesXml) {
    var start = xml.indexOf("<w:body"), end = xml.lastIndexOf("</w:body>");
    var body = start >= 0 ? xml.slice(start, end > start ? end : xml.length) : xml;
    var fields = [];
    var paras = parseBlock(body, fields);
    var fx = footnotesXml;
    if (!fx) {
      var part = /<pkg:part[^>]*pkg:name="\/word\/footnotes\.xml"[^>]*>([\s\S]*?)<\/pkg:part>/.exec(xml);
      if (part) fx = part[1];
    }
    var notes = [];
    if (fx) {
      var re = /<w:footnote\b([^>]*)>([\s\S]*?)<\/w:footnote>/g, m;
      while ((m = re.exec(fx))) {
        if (/w:type="/.test(m[1])) continue;               // separadores
        var id = /w:id="(-?\d+)"/.exec(m[1]);
        notes.push({ id: id ? id[1] : String(notes.length), paragraphs: parseBlock(m[2], fields, true) });
      }
    }
    return { paragraphs: paras, notes: notes, fields: fields };
  }

  function parseBlock(body, fields, inNote) {
    var re = /<(\/?)([A-Za-z][\w.-]*:[\w.-]+|[A-Za-z][\w.-]*)((?:\s+[^>]*?)?)(\/?)>|([^<]+)/g;
    var paras = [];
    var p = null, run = null, skip = 0, skipTag = [], inT = false, inInstr = false, instr = "";
    var depthP = 0, tbl = 0, inPPr = false, sdt = [], inSdtPr = false;
    var SKIP = { "w:txbxContent": 1, "mc:Fallback": 1, "w:delText": 1, "w:del": 1, "w:moveFrom": 1 };
    var m;
    function attr(a, name) { var r = new RegExp(name + "=\"([^\"]*)\"").exec(a || ""); return r ? r[1] : null; }
    function inCitador(prefix) { return sdt.some(function (t) { return t.indexOf(prefix) === 0; }); }
    function newPara() { return { text: "", runs: [], style: "", inTable: tbl > 0, numbered: false, inBib: inCitador("CITADOR:BIB") }; }
    while ((m = re.exec(body))) {
      if (m[5] != null) {
        if (skip) continue;
        if (inInstr) { instr += decodeXml(m[5]); continue; }
        if (inT && p && run) { var t = decodeXml(m[5]); run.t += t; }
        continue;
      }
      var closing = m[1] === "/", tag = m[2], attrs = m[3], selfClose = m[4] === "/";
      if (SKIP[tag]) {
        if (selfClose) continue;
        if (!closing) { skip++; skipTag.push(tag); }
        else if (skipTag.length && skipTag[skipTag.length - 1] === tag) { skip--; skipTag.pop(); }
        continue;
      }
      if (skip) continue;
      if (tag === "w:tbl" && !selfClose) { tbl += closing ? -1 : 1; continue; }
      // controles de contenido: lo que ya es del Citador no se vuelve a convertir
      if (tag === "w:sdt" && !selfClose) { if (closing) sdt.pop(); else sdt.push(""); continue; }
      if (tag === "w:sdtPr" && !selfClose) { inSdtPr = !closing; continue; }
      if (tag === "w:tag" && inSdtPr && !closing && sdt.length) { sdt[sdt.length - 1] = attr(attrs, "w:val") || ""; continue; }
      if (tag === "w:p") {
        if (closing) {
          depthP--;
          if (p && depthP === 0) { finishPara(p); paras.push(p); p = null; }
        } else if (selfClose) {
          if (depthP === 0) paras.push(newPara());
        } else {
          depthP++;
          if (depthP === 1) p = newPara();
        }
        continue;
      }
      if (!p) continue;
      if (tag === "w:pPr" && !selfClose) { inPPr = !closing; continue; }
      if (tag === "w:pStyle" && !closing) { p.style = attr(attrs, "w:val") || ""; continue; }
      if (tag === "w:numPr" && inPPr && !closing) { p.numbered = true; continue; }
      if (tag === "w:r") {
        if (closing) { if (run && run.t) p.runs.push(run); run = null; }
        else if (!selfClose) run = { t: "", i: false, b: false, sup: false, cc: inCitador("CITADOR:C:") };
        continue;
      }
      if (!run) continue;
      if (tag === "w:vertAlign" && !closing) { run.sup = attr(attrs, "w:val") === "superscript"; continue; }
      if ((tag === "w:i" || tag === "w:b") && !closing) {
        var v = attr(attrs, "w:val");
        run[tag === "w:i" ? "i" : "b"] = !(v === "0" || v === "false");
        continue;
      }
      if (tag === "w:t") { inT = !closing && !selfClose; continue; }
      if (tag === "w:instrText") {
        if (!closing && !selfClose) { inInstr = true; instr = ""; }
        else if (closing) {
          inInstr = false;
          var fm = /ADDIN\s+(EN\.CITE|ZOTERO_ITEM|CSL_CITATION|Mendeley|ZOTERO_BIBL|EN\.REFLIST)/.exec(instr);
          if (fm) fields.push({ paragraph: paras.length, kind: fm[1], note: !!inNote });
        }
        continue;
      }
      if ((tag === "w:tab") && !closing) { run.t += "\t"; continue; }
      if ((tag === "w:br" || tag === "w:cr") && !closing) { run.t += "\n"; continue; }
      if (tag === "w:noBreakHyphen" && !closing) { run.t += "-"; continue; }
    }
    return paras;
  }

  function finishPara(p) {
    // unir tramos con el mismo formato
    var out = [];
    p.runs.forEach(function (r) {
      var last = out[out.length - 1];
      if (last && last.i === r.i && last.b === r.b && last.sup === r.sup && !!last.cc === !!r.cc) last.t += r.t;
      else out.push(r.cc ? { t: r.t, i: r.i, b: r.b, sup: r.sup, cc: true } : { t: r.t, i: r.i, b: r.b, sup: r.sup });
    });
    p.runs = out;
    p.text = out.map(function (r) { return r.t; }).join("");
  }

  /** Párrafos a partir de texto plano (pruebas y documento de demostración). */
  function paragraphsFromText(text) {
    return String(text).split(/\n/).map(function (t) { return { text: t, runs: [{ t: t, i: false, b: false, sup: false }], style: "" }; });
  }

  // ---------------------------------------------------------------------------
  // 2. La biblioteca del manuscrito
  // ---------------------------------------------------------------------------
  function yearOfItem(it) {
    var d = it && it.issued;
    if (d && d["date-parts"] && d["date-parts"][0] && d["date-parts"][0][0]) return String(d["date-parts"][0][0]);
    if (d && (d.literal || d.raw)) { var m = /(19|20)\d{2}/.exec(d.literal || d.raw); if (m) return m[0]; }
    return "";
  }
  function familyOf(a) { return a ? (a.family || a.literal || "") : ""; }

  /**
   * entries: [{key, item}] en el orden de la biblioteca. Usa srb.source del buscador si existe.
   * Devuelve [{key, item, n, original, surnames:[...], years:[...]}].
   */
  function prepareLibrary(entries) {
    var withRef = entries.filter(function (e) { return e.item && e.item.srb && e.item.srb.source && e.item.srb.source.manuscriptRef; }).length;
    return entries.map(function (e, i) {
      var it = e.item, src = (it.srb && it.srb.source) || {};
      var original = src.original || "";
      var n = withRef ? (parseInt(src.manuscriptRef, 10) || null) : null;
      var surnames = [], years = [];
      var f = familyOf((it.author || [])[0] || (it.editor || [])[0]);
      if (f) surnames.push(normWords(f));
      var f2 = familyOf((it.author || [])[1]);
      // primer autor tal como estaba escrito en el manuscrito: lo que va antes de la primera coma
      // (Harvard/APA: «Abu Ishkheidem, I.,») o de las iniciales (Vancouver: «Abraldes MJ,»)
      if (original) {
        var o = original.replace(/^\s*\[?\d+[\].)]?\s+/, "");
        var m1 = /^([^,(]+?)(?:,|\s+[A-Z]{1,3}(?:[,.\s]|$))/.exec(o);
        if (m1) { var s1 = normWords(m1[1]); if (s1 && surnames.indexOf(s1) < 0) surnames.push(s1); }
        var my = /\((\d{4})[a-z]?\)|\b((?:19|20)\d{2})[a-z]?\b/.exec(o);
        if (my) years.push(my[1] || my[2]);
      }
      var y = yearOfItem(it);
      if (y && years.indexOf(y) < 0) years.push(y);
      return { key: e.key, item: it, n: n, idx: i, original: original, surnames: surnames, second: f2 ? normWords(f2) : "", years: years };
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Encontrar las citas
  // ---------------------------------------------------------------------------
  var YEAR = "(?:19|20)\\d{2}[a-z]?|in press|en prensa|n\\.d\\.|s\\.f\\.";
  var AY_PART = new RegExp("^(?:(?:see|cf\\.|e\\.g\\.,?|i\\.e\\.,?|véase|ver)\\s+)?" +
    "([A-ZÀ-ÝÑ][^;()]*?)" +                                   // autores
    ",?\\s+((?:" + YEAR + ")(?:\\s*,\\s*(?:" + YEAR + "))*)" + // uno o varios años
    "(?:\\s*,\\s*((?:pp?\\.|p\\.)\\s*[\\d\\-–]+))?\\s*$", "i");

  function parseAuthorYearGroup(inner) {
    var parts = inner.split(/\s*;\s*/);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var m = AY_PART.exec(parts[i].trim());
      if (!m) return null;
      var authors = m[1].trim();
      if (/\d/.test(authors) || authors.length > 80) return null;
      var years = m[2].split(/\s*,\s*/);
      years.forEach(function (y) {
        var ym = /^(\d{4})([a-z]?)$/.exec(y);
        out.push({ authors: authors, year: ym ? ym[1] : y, suffix: ym ? ym[2] : "", loc: m[3] || "" });
      });
    }
    return out;
  }

  function expandNumbers(body) {
    var nums = [];
    var ok = body.split(/\s*,\s*/).every(function (tok) {
      var r = /^(\d{1,4})(?:\s*[-–—]\s*(\d{1,4}))?$/.exec(tok.trim());
      if (!r) return false;
      var a = +r[1], b = r[2] ? +r[2] : a;
      if (b < a || b - a > 200) return false;
      for (var k = a; k <= b; k++) nums.push(k);
      return true;
    });
    return ok ? nums : null;
  }

  /** Índice del párrafo en el que empieza el cuerpo (después de autores y afiliaciones). */
  function bodyStart(paras) {
    var heads = [/^\s*(introduction|introducción|introduccion|background|antecedentes)\b/i, /^\s*(abstract|resumen|summary)\b/i];
    for (var h = 0; h < heads.length; h++)
      for (var i = 0; i < paras.length; i++) if (heads[h].test(paras[i].text) && paras[i].text.length < 60) return i;
    for (var j = 0; j < paras.length; j++) if (heads[1].test(paras[j].text)) return j;
    return 0;
  }

  var REF_HEAD = /^\s*(references?|referencias(?: bibliográficas)?|bibliograf[ií]a|bibliography|literature cited|works cited)\s*:?\s*$/i;

  /**
   * Cada cita candidata: {p, from, to, text, kind, parts | nums, sup, inTable, dataLike}
   * where: {area:"body"} o {area:"fn", note:i} (se copia en cada candidata).
   */
  function findCandidates(paras, from, to, maxRef, where) {
    var out = [];
    where = where || { area: "body" };
    var ccRanges = [];
    function push(c) {
      if (ccRanges.some(function (r) { return c.from < r[1] && c.to > r[0]; })) return;   // ya es una cita del Citador
      c.area = where.area; if (where.area === "fn") c.note = where.note; c.inTable = !!paras[c.p].inTable; out.push(c);
    }
    for (var pi = from; pi < to; pi++) {
      var para = paras[pi], text = para.text;
      if (!text || REF_HEAD.test(text) || para.inBib) continue;
      ccRanges = [];
      var cpos = 0;
      para.runs.forEach(function (r) { if (r.cc) ccRanges.push([cpos, cpos + r.t.length]); cpos += r.t.length; });
      var m, re;
      // autor-año entre paréntesis (también varias referencias separadas por «;»)
      re = /\(([^()]{4,400})\)/g;
      while ((m = re.exec(text))) {
        var parts = parseAuthorYearGroup(m[1]);
        if (parts) push({ p: pi, from: m.index, to: m.index + m[0].length, text: m[0], kind: "author-year", parts: parts });
      }
      // números entre corchetes o paréntesis
      re = /([\[(])\s*(\d{1,4}(?:\s*[-–—,]\s*\d{1,4})*)\s*([\])])/g;
      while ((m = re.exec(text))) {
        if ((m[1] === "[") !== (m[3] === "]")) continue;
        var nums = expandNumbers(m[2]);
        if (!nums) continue;
        // (2024): un solo número de 4 cifras entre paréntesis es un año
        if (m[1] === "(" && /^\d{4}$/.test(m[2].trim())) continue;
        var prev = text.slice(0, m.index);
        if (m[1] === "(" && /[A-Za-z0-9=<>±]$/.test(prev)) continue;              // «Table(1)», «x(2)»…
        // «28 (14)», «45% (12)», «n = 30 (25)»: datos, no citas
        var dataLike = m[1] === "(" && (/(\d[\d.,]*\s*%?|[=<>≤≥±])\s*$/.test(prev) ||
          /\b(mg|kg|g|µg|mcg|ml|mL|l|L|mmHg|mmol|h|min|s|años|years?|months?|meses|days?|días|weeks?|semanas)\s*$/.test(prev));
        if (dataLike) { out.dataLike = (out.dataLike || 0) + 1; continue; }
        if (nums.some(function (n) { return n < 1 || n > Math.max(maxRef * 3, maxRef + 20); })) continue;
        push({ p: pi, from: m.index, to: m.index + m[0].length, text: m[0], kind: m[1] === "[" ? "brackets" : "parens", nums: nums });
      }
      // superíndices: con formato de superíndice
      var pos = 0;
      para.runs.forEach(function (r) {
        var start = pos;
        pos += r.t.length;
        if (!r.sup) return;
        var mm = /^(\s*)(\d{1,4}(?:\s*[-–—,]\s*\d{1,4})*)(\s*)$/.exec(r.t);
        if (!mm) return;
        var nums2 = expandNumbers(mm[2]);
        if (!nums2) return;
        var before = text.slice(0, start + mm[1].length);
        if (/\d$/.test(before)) return;                                   // 10⁹
        if (/(^|[\s(\/·])(?:[cmkµμnd]?m|ft|in)$/.test(before) && /^[23]$/.test(mm[2])) return; // m², cm³
        if (nums2.some(function (n) { return n < 1 || n > Math.max(maxRef * 3, maxRef + 20); })) return;
        var f = start + mm[1].length;
        push({ p: pi, from: f, to: f + mm[2].length, text: mm[2], kind: "sup", nums: nums2, sup: true });
      });
      // superíndices escritos con caracteres ¹²³ (y ⁻ para rangos)
      re = /[⁰¹²³⁴⁵⁶⁷⁸⁹](?:[⁰¹²³⁴⁵⁶⁷⁸⁹⁻˒,]*[⁰¹²³⁴⁵⁶⁷⁸⁹])?/g;
      while ((m = re.exec(text))) {
        var plain = m[0].replace(/./g, function (c) { return SUPMAP[c] || c; });
        var nums3 = expandNumbers(plain);
        if (!nums3) continue;
        var bf = text.slice(0, m.index);
        if (/\d$/.test(bf) || (/(^|[\s(\/·])(?:[cmkµμnd]?m|ft|in)$/.test(bf) && /^[23]$/.test(plain))) continue;
        if (nums3.some(function (n) { return n < 1 || n > Math.max(maxRef * 3, maxRef + 20); })) continue;
        push({ p: pi, from: m.index, to: m.index + m[0].length, text: m[0], kind: "sup", nums: nums3, sup: true, unicode: true });
      }
    }
    return out;
  }

  /**
   * Tabla número → referencia leída de la lista escrita a mano (cuando la biblioteca no trae el número
   * del manuscrito). Cada entrada numerada («1.», «[1]», «1)» o numeración automática de Word) se
   * empareja por DOI, PMID o título. Devuelve {heading, from, to, rows:[{n, p, key, how, doubt, text}]}.
   */
  function tableFromList(paras, lib, after) {
    var h = -1;
    for (var i = paras.length - 1; i >= after; i--) if (REF_HEAD.test(paras[i].text)) { h = i; break; }
    if (h < 0) return null;
    var rows = [], auto = 0, last = h;
    var STOP = /^\s*(tables?|tablas?|figures?|figuras?|fig\.|figure legends|pies de figura|appendix|anexos?|supplementary|material suplementario)\b/i;
    for (var q = h + 1; q < paras.length; q++) {
      var t = paras[q].text;
      if (!t.trim()) continue;
      if (STOP.test(t) && t.length < 80) break;
      var lab = /^\s*\[?(\d{1,4})[\].)]?\s+/.exec(t);
      var n = lab ? +lab[1] : paras[q].numbered ? ++auto : rows.length + 1;
      rows.push({ n: n, p: q, text: t, runs: paras[q].runs, key: null, how: null, doubt: false });
      last = q;
    }
    if (!rows.length) return null;
    var byDoi = {}, byPmid = {};
    lib.forEach(function (e) {
      if (e.item.DOI) byDoi[String(e.item.DOI).toLowerCase()] = e;
      if (e.item.PMID) byPmid[String(e.item.PMID)] = e;
    });
    var used = {};
    rows.forEach(function (r) {
      var dm = /\b(10\.\d{4,9}\/[^\s"<>]+?)(?=[.,;]?(?:\s|$))/i.exec(r.text);
      var pm = /PMID:?\s*(\d{5,9})/i.exec(r.text);
      var e = null;
      if (dm && byDoi[dm[1].toLowerCase()]) { e = byDoi[dm[1].toLowerCase()]; r.how = "DOI"; }
      else if (pm && byPmid[pm[1]]) { e = byPmid[pm[1]]; r.how = "PMID"; }
      else {
        var best = null, bs = 0, second = 0;
        lib.forEach(function (x) {
          var sc = entryScore(r.text, x);
          if (sc > bs) { second = bs; bs = sc; best = x; } else if (sc > second) second = sc;
        });
        if (best) { e = best; r.how = "título"; if (bs === second) r.doubt = true; }
      }
      if (e) {
        r.key = e.key;
        if (used[e.key]) { r.doubt = true; used[e.key].doubt = true; }
        used[e.key] = r;
      }
    });
    return { heading: h, from: rows[0].p, to: last, rows: rows };
  }

  /** Números leídos → claves de la biblioteca según la tabla. */
  function mapNumbers(nums, table) {
    var keys = [], missing = [], doubtful = [];
    nums.forEach(function (n) {
      var row = table[n];
      if (row && row.key) {
        if (keys.indexOf(row.key) < 0) keys.push(row.key);
        if (row.doubt && !row.confirmed) doubtful.push(n);
      } else missing.push(String(n));
    });
    return { keys: keys, missing: missing, doubtful: doubtful };
  }

  // ---------------------------------------------------------------------------
  // 4. Emparejar con la biblioteca
  // ---------------------------------------------------------------------------
  function authorsMatch(authors, e) {
    var a = authors.replace(/\s+(et al\.?|y cols?\.?|y otros|and others|et coll\.?)\s*$/i, "");
    var pieces = a.split(/\s*(?:,|&|\band\b|\by\b|\be\b|\bund\b)\s*/i).filter(Boolean);
    var first = normWords(pieces[0] || "");
    if (!first) return false;
    var okFirst = e.surnames.some(function (s) { return s === first || s.replace(/ /g, "") === first.replace(/ /g, ""); });
    if (!okFirst) return false;
    if (pieces.length === 2 && !/et al/i.test(authors) && e.second) {
      var second = normWords(pieces[1]);
      if (second && second !== e.second) return false;
    }
    return true;
  }

  function matchCandidates(cands, lib) {
    var byN = {};
    lib.forEach(function (e) { if (e.n != null && !byN[e.n]) byN[e.n] = e; });
    var problems = [];
    cands.forEach(function (c) {
      c.keys = []; c.missing = [];
      if (c.nums) {
        c.nums.forEach(function (n) {
          if (byN[n]) { if (c.keys.indexOf(byN[n].key) < 0) c.keys.push(byN[n].key); }
          else c.missing.push(String(n));
        });
      } else {
        c.parts.forEach(function (pt) {
          var hits = lib.filter(function (e) { return authorsMatch(pt.authors, e) && (e.years.indexOf(pt.year) >= 0 || !/^\d{4}$/.test(pt.year)); });
          var pick = null;
          if (hits.length === 1) pick = hits[0];
          else if (hits.length > 1) {
            // Smith 2020a / 2020b: por el orden de la lista de referencias
            hits.sort(function (x, y) { return (x.n || x.idx + 1) - (y.n || y.idx + 1); });
            if (pt.suffix) pick = hits[pt.suffix.charCodeAt(0) - 97] || null;
            else {
              // varias del mismo autor y año: si alguna lleva ese año como el manuscrito, esa
              var exact = hits.filter(function (e) { return e.years[0] === pt.year; });
              pick = exact.length === 1 ? exact[0] : hits[0];
              c.ambiguous = true;
            }
          }
          if (pick) {
            if (c.keys.indexOf(pick.key) < 0) c.keys.push(pick.key);
            if (pt.loc) { c.loc = c.loc || {}; c.loc[pick.key] = pt.loc; }
          } else c.missing.push(pt.authors + ", " + pt.year + pt.suffix);
        });
      }
      if (c.missing.length) problems.push(c);
    });
    return problems;
  }

  // ---------------------------------------------------------------------------
  // 5. La lista de referencias
  // ---------------------------------------------------------------------------
  function stripNumberLabel(t) { return t.replace(/^\s*(?:\[\d+\]|\(\d+\)|\d+[.)]?)\s*/, ""); }

  function entryScore(text, e) {
    var t = normWords(stripNumberLabel(text));
    if (!t || t.length < 20) return 0;
    if (e.original && normWords(e.original) === t) return 3;
    var title = normWords(e.item.title || "");
    if (title.length > 12 && t.indexOf(title.slice(0, Math.min(60, title.length))) >= 0) return 2;
    if (e.original) {
      var o = normWords(e.original);
      if (o.length > 30 && (t.indexOf(o.slice(0, 50)) >= 0 || o.indexOf(t.slice(0, 50)) >= 0)) return 2;
    }
    return 0;
  }

  /**
   * Bloque de la lista de referencias: {heading, from, to (incl.), entries:[{p, key|null, text}], complete}
   */
  function findBibliography(paras, lib, after) {
    var matched = [];
    for (var i = after; i < paras.length; i++) {
      var best = null, bs = 0;
      for (var j = 0; j < lib.length; j++) {
        var s = entryScore(paras[i].text, lib[j]);
        if (s > bs) { bs = s; best = lib[j]; if (s === 3) break; }
      }
      if (best) matched.push({ p: i, key: best.key });
    }
    if (!matched.length) return null;
    // el bloque más largo de párrafos de referencias seguidos (con huecos de hasta 2 párrafos)
    var blocks = [], cur = [matched[0]];
    for (var k = 1; k < matched.length; k++) {
      if (matched[k].p - cur[cur.length - 1].p <= 3) cur.push(matched[k]);
      else { blocks.push(cur); cur = [matched[k]]; }
    }
    blocks.push(cur);
    blocks.sort(function (a, b) { return b.length - a.length; });
    var blk = blocks[0];
    var from = blk[0].p, to = blk[blk.length - 1].p;
    var heading = -1;
    for (var h = from - 1; h >= Math.max(0, from - 3); h--) {
      if (REF_HEAD.test(paras[h].text)) { heading = h; break; }
      if (paras[h].text.trim()) break;
    }
    var byP = {};
    blk.forEach(function (x) { byP[x.p] = x.key; });
    var entries = [], unknown = [];
    for (var q = from; q <= to; q++) {
      if (!paras[q].text.trim()) continue;
      entries.push({ p: q, key: byP[q] || null, text: paras[q].text, runs: paras[q].runs });
      if (!byP[q]) unknown.push(q);
    }
    return { heading: heading, from: from, to: to, entries: entries, unknown: unknown, complete: !unknown.length };
  }

  /** Busca s en text sin distinguir mayúsculas; devuelve el trozo tal como está escrito o null. */
  function findCaseless(text, s) {
    if (!s) return null;
    var fold = function (x) { return String(x).toLowerCase().replace(/[\u00a0\u2009\u202f]/g, " ").replace(/[\u2010\u2011]/g, "-"); };
    var lt = fold(text), ls = fold(s);
    if (lt.length !== text.length || ls.length !== String(s).length) return null;
    var i = lt.indexOf(ls);
    while (i >= 0) {
      var before = text.charAt(i - 1), after = text.charAt(i + ls.length);
      if (!/[A-Za-zÀ-ÿ0-9]/.test(before) && !/[A-Za-zÀ-ÿ0-9]/.test(after)) return text.substr(i, ls.length);
      i = lt.indexOf(ls, i + 1);
    }
    return null;
  }

  /**
   * Título, revista y URL como los escribió el manuscrito cuando es el mismo texto con otras
   * mayúsculas («Burden of disease study…» frente a «Burden of Disease Study…» de PubMed,
   * «The Lancet» frente a «Lancet (London, England)»). Cambia el item; devuelve si cambió algo.
   */
  function adoptManuscriptForms(it, text) {
    var changed = false;
    var t = it.title ? findCaseless(text, it.title) || findCaseless(text, String(it.title).replace(/\.$/, "")) : null;
    if (t && t !== it.title && t !== String(it.title).replace(/\.$/, "")) { it.title = t; changed = true; }
    var full = it["container-title"] || "";
    var bare = full.replace(/\s*\([^)]*\)\s*$/, "");
    var cands = [full, "The " + bare, bare].filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    for (var i = 0; i < cands.length; i++) {
      var j = findCaseless(text, cands[i]);
      // el nombre sin el lugar de NLM («Retina», no «Retina (Philadelphia, Pa.)») cuenta como completo
      if (j && (j !== it["container-title-short"] || (j !== full && cands[i] !== full))) {
        if (j !== full) { it["container-title"] = j; changed = true; }
        break;
      }
    }
    if (it.URL) {
      var u = findCaseless(text, it.URL);
      if (u && u !== it.URL) { it.URL = u; changed = true; }
    }
    return changed;
  }

  // ---------------------------------------------------------------------------
  // 6. Formato: citas en el texto y estilo de bibliografía
  // ---------------------------------------------------------------------------
  /** Posición de las citas frente al punto: «before», «after» o «keep» si el documento las mezcla. */
  function detectPunct(paraOf, cites) {
    var votes = { before: 0, after: 0 };
    cites.forEach(function (c) {
      var t = paraOf(c).text;
      var pre = t.slice(0, c.from), post = t.slice(c.to);
      if (/^\s*[.,]/.test(post)) votes.before++;
      else if (/[A-Za-zÀ-ÿ0-9)\]%][.,]\s*$/.test(pre) && !/\bal\.\s*$/.test(pre)) votes.after++;
    });
    var tot = votes.before + votes.after;
    if (!tot) return "keep";
    if (votes.before / tot >= 0.8) return "before";
    if (votes.after / tot >= 0.8) return "after";
    return "keep";
  }

  function intextConfig(kind, cites, paraOf, parseIntextCore) {
    var cfg;
    if (kind === "author-year") {
      // la cita con más referencias es la mejor muestra (separadores, «et al.», «&»)
      var sample = cites.slice().sort(function (a, b) { return b.parts.length - a.parts.length; })[0];
      cfg = parseIntextCore ? parseIntextCore(sample.text) : null;
      cfg = cfg || { mode: "author-year", enclose: "parens", ayInner: ", " };
      if (!cfg.and) {
        var two = cites.map(function (c) { return /[a-zà-ÿ]\s(&|and|y)\s[A-ZÀ-Ý]/.exec(c.text); }).filter(Boolean)[0];
        if (two) cfg.and = two[1];
      }
      // «et al.» a partir de cuántos autores: lo que se ve en los datos
      cfg.etAlMin = 3;
    } else {
      var s2 = cites.slice().sort(function (a, b) { return b.text.length - a.text.length; })[0];
      cfg = parseIntextCore ? parseIntextCore(kind === "sup" && !s2.unicode ? s2.text : s2.text, kind === "sup") : null;
      cfg = cfg || { mode: "number" };
      // guion de rango y separador: de las citas que los tienen
      var plain = function (c) { return c.text.replace(/./g, function (ch) { return SUPMAP[ch] || ch; }); };
      var rng = cites.map(plain).filter(function (t) { return /\d\s*[-–—]\s*\d/.test(t); })[0];
      if (rng) { cfg.compress = true; cfg.dash = /–/.test(rng) ? "–" : /—/.test(rng) ? "—" : "-"; }
      var sep = cites.map(plain).filter(function (t) { return /\d\s*,\s*\d/.test(t); })[0];
      if (sep) cfg.numSep = /,\s/.test(sep) ? ", " : ",";
      cfg.mode = "number";
      cfg.sup = kind === "sup";
      cfg.enclose = kind === "brackets" ? "brackets" : kind === "parens" ? "parens" : "none";
    }
    cfg.punct = detectPunct(paraOf, cites);
    cfg.autoFromStyle = true;
    return cfg;
  }

  // ---------------------------------------------------------------------------
  // 7. Todo junto
  // ---------------------------------------------------------------------------
  var KIND_NAME = { brackets: "corchetes", parens: "paréntesis", sup: "superíndice", "author-year": "autor-año" };

  function blockFromList(list) {
    var entries = list.rows.map(function (r) { return { p: r.p, key: r.key, text: r.text, runs: r.runs }; });
    var unknown = list.rows.filter(function (r) { return !r.key; }).map(function (r) { return r.p; });
    return { heading: list.heading, from: list.from, to: list.to, entries: entries, unknown: unknown, complete: !unknown.length };
  }

  /** Estado de una cita numérica: segura o revisar, con los motivos. */
  function judgeNumeric(c, dom, table) {
    var m = mapNumbers(c.nums, table);
    c.keys = m.keys; c.missing = m.missing; c.doubtful = m.doubtful;
    var why = [];
    if (m.missing.length) why.push((m.missing.length > 1 ? "Números sin referencia: " : "Número sin referencia: ") + m.missing.join(", "));
    if (m.doubtful.length) why.push("Referencia " + m.doubtful.join(", ") + " emparejada con dudas en la lista");
    if (c.kind === "parens" && dom !== "parens") why.push("Número entre paréntesis en un documento que cita con " + KIND_NAME[dom]);
    if (c.kind === "parens" && c.inTable) why.push("Número entre paréntesis dentro de una tabla");
    if (c.kind === "sup" && c.inTable) why.push("Superíndice dentro de una tabla (puede ser una llamada a nota)");
    if (!m.keys.length && !why.length) why.push("Sin referencias");
    c.reasons = why;
    c.state = why.length ? "review" : "safe";
    if (c.kind !== dom && c.state === "safe") c.info = "Formato distinto del resto (" + KIND_NAME[c.kind] + ")";
    return c;
  }

  /**
   * paras: resultado de parseParagraphs (o paragraphsFromText).
   * entries: [{key, item}] — la biblioteca del manuscrito.
   * deps: {parseIntextCore, inferStyle, E (motor), B (bibliografía)} opcionales.
   */
  function plan(parsed, entries, deps) {
    deps = deps || {};
    var paras = parsed.paragraphs || parsed, notes = parsed.notes || [];
    var paraOf = function (c) { return c.area === "fn" ? notes[c.note].paragraphs[c.p] : paras[c.p]; };
    var lib = prepareLibrary(entries);
    var byKey = {};
    lib.forEach(function (e) { byKey[e.key] = e; });
    var start = bodyStart(paras);

    // tabla número → referencia: el número del manuscrito que guarda el buscador o, si no, la lista escrita a mano
    var list = tableFromList(paras, lib, start);
    var table = {}, source = null;
    if (lib.some(function (e) { return e.n != null; })) {
      source = "buscador";
      lib.forEach(function (e) { if (e.n != null && !table[e.n]) table[e.n] = { n: e.n, key: e.key, how: "Buscador", doubt: false }; });
    } else if (list) {
      source = "lista";
      list.rows.forEach(function (r) {
        if (table[r.n]) { r.doubt = true; return; }
        table[r.n] = r;
        if (r.key && byKey[r.key].n == null) byKey[r.key].n = r.n;
      });
    }
    var maxRef = Object.keys(table).reduce(function (m, n) { return Math.max(m, +n); }, 0) || lib.length;

    // la lista escrita a mano (para sustituirla): por el texto original o el título de cada referencia
    var bib = findBibliography(paras, lib, start);
    if (list && (!bib || list.rows.length >= bib.entries.length)) bib = blockFromList(list);
    var end = bib ? (bib.heading >= 0 ? bib.heading : bib.from) : paras.length;

    var all = findCandidates(paras, start, end, maxRef, { area: "body" });
    var dataLike = all.dataLike || 0;
    notes.forEach(function (nt, i) {
      var c = findCandidates(nt.paragraphs, 0, nt.paragraphs.length, maxRef, { area: "fn", note: i });
      dataLike += c.dataLike || 0;
      all = all.concat(c);
    });

    var count = { "author-year": 0, brackets: 0, parens: 0, sup: 0 };
    all.forEach(function (c) { count[c.kind]++; });
    var numeric = count.brackets + count.parens + count.sup;
    var mode = count["author-year"] > numeric ? "author-year" : numeric ? "number" : null;
    var dom = mode === "number" ? ["sup", "brackets", "parens"].sort(function (a, b) { return count[b] - count[a]; })[0] : mode;
    // al revisar lo que quedó tras una conversión, el estilo dominante es el del manuscrito entero
    if (deps.kind && deps.kind !== "author-year" && mode === "number") dom = deps.kind;

    var cites = all.filter(function (c) { return mode === "author-year" ? c.kind === "author-year" : c.kind !== "author-year"; });
    cites.sort(function (a, b) {
      var aa = a.area === "fn" ? 1 : 0, bb = b.area === "fn" ? 1 : 0;
      return aa - bb || (a.note || 0) - (b.note || 0) || a.p - b.p || a.from - b.from;
    });
    // sin solapes (p. ej. superíndice dentro de un paréntesis)
    cites = cites.filter(function (c, i) {
      var prev = cites[i - 1];
      return !prev || prev.area !== c.area || prev.note !== c.note || prev.p !== c.p || prev.to <= c.from;
    });

    if (mode === "author-year") {
      matchCandidates(cites, lib);
      cites.forEach(function (c) {
        var why = [];
        if (c.missing.length) why.push("No encuentro: " + c.missing.join("; "));
        if (c.ambiguous) why.push("Mismo autor y año en varias referencias");
        c.reasons = why; c.state = why.length ? "review" : "safe";
      });
    } else if (mode === "number") {
      cites.forEach(function (c) { judgeNumeric(c, dom, table); });
    }
    cites.forEach(function (c, i) {
      c.id = i;
      c.selected = c.state === "safe";
      var t = paraOf(c).text;
      c.before = t.slice(Math.max(0, c.from - 90), c.from);
      c.after = t.slice(c.to, c.to + 40);
      c.retracted = (c.keys || []).filter(function (k) { var q = byKey[k].item.srb && byKey[k].item.srb.qc; return q && q.retracted; });
    });

    var used = {};
    cites.forEach(function (c) { (c.keys || []).forEach(function (k) { used[k] = true; }); });
    var inTable = mode === "number" ? Object.keys(table).map(function (n) { return table[n].key; }).filter(Boolean) : lib.map(function (e) { return e.key; });
    var uncited = deps.remaining ? [] : inTable.filter(function (k, i, a) { return !used[k] && a.indexOf(k) === i; });
    var missingNumbers = [];
    cites.forEach(function (c) { (c.missing || []).forEach(function (n) { if (missingNumbers.indexOf(n) < 0) missingNumbers.push(n); }); });

    var domCites = cites.filter(function (c) { return c.kind === dom; });
    var intext = mode ? intextConfig(dom, domCites, paraOf, deps.parseIntextCore) : null;
    // posición frente al punto: la de todas las citas; si el documento mezcla, se conserva cada una
    if (intext) intext.punct = detectPunct(paraOf, cites.filter(function (c) { return c.state === "safe" || c.kind === dom; }));

    // título, revista y URL tal como los escribió el manuscrito (si solo cambian mayúsculas)
    var adopted = 0;
    if (bib) bib.entries.forEach(function (x) { if (x.key && adoptManuscriptForms(byKey[x.key].item, x.text)) adopted++; });

    // estilo de bibliografía deducido de la propia lista del manuscrito
    var style = null, styleReport = null;
    if (bib && deps.inferStyle && intext) {
      var pairs = bib.entries.filter(function (x) { return x.key; }).slice(0, 25).map(function (x) {
        var it = JSON.parse(JSON.stringify(byKey[x.key].item)); it.id = x.key;
        return { text: x.text, runs: x.runs, item: it };
      });
      try {
        var r = deps.inferStyle(pairs, deps.E ? deps.E.normalizeIntext(intext) : intext, deps.styleName || "Estilo del manuscrito");
        style = r.style; styleReport = r.report;
      } catch (e) { styleReport = { error: String(e && e.message || e) }; }
    }

    var rows = Object.keys(table).map(function (n) { return table[n]; }).sort(function (a, b) { return a.n - b.n; });
    return {
      mode: mode, kind: dom, source: source, table: table, rows: rows,
      intext: intext, style: style, styleReport: styleReport, adopted: adopted,
      citations: cites,
      safe: cites.filter(function (c) { return c.state === "safe"; }).length,
      review: cites.filter(function (c) { return c.state === "review"; }).length,
      ok: cites.filter(function (c) { return c.keys && c.keys.length && !c.missing.length; }).length,
      problems: cites.filter(function (c) { return c.missing && c.missing.length; }),
      unmatched: cites.filter(function (c) { return !c.keys || !c.keys.length; }).length,
      missingNumbers: missingNumbers, uncited: uncited, dataLike: dataLike,
      bibliography: bib, fields: parsed.fields || [],
      library: lib, bodyStart: start, otherKinds: count, notes: notes.length
    };
  }

  /** Cambiar a mano los números de una cita (en la revisión). */
  function setNumbers(p, c, text) {
    var plain = String(text).replace(/./g, function (ch) { return SUPMAP[ch] || ch; }).replace(/[\[\]()]/g, "");
    var nums = expandNumbers(plain.trim());
    if (!nums) return false;
    c.nums = nums;
    judgeNumeric(c, p.kind, p.table);
    c.edited = true;
    if (!c.missing.length && c.keys.length) c.selected = true;
    return true;
  }

  /** Confirmar o cambiar la referencia de un número dudoso de la tabla. */
  function setRow(p, n, key, confirmed) {
    var row = p.table[n];
    if (!row) row = p.table[n] = { n: +n, key: null, how: "a mano" };
    if (key !== undefined) { row.key = key; row.how = "a mano"; }
    row.confirmed = confirmed !== false;
    p.rows = Object.keys(p.table).map(function (k) { return p.table[k]; }).sort(function (a, b) { return a.n - b.n; });
    p.citations.forEach(function (c) { if (c.nums && c.nums.indexOf(+n) >= 0) { var was = c.state; judgeNumeric(c, p.kind, p.table); if (was !== "safe" && c.state === "safe") c.selected = true; } });
    p.safe = p.citations.filter(function (c) { return c.state === "safe"; }).length;
    p.review = p.citations.length - p.safe;
  }

  /** Cómo quedaría cada cita con el Citador (para el resumen y las pruebas). */
  function preview(p, deps, styleOverride) {
    var E = deps.E, B = deps.B;
    var items = {};
    p.library.forEach(function (e) { var it = JSON.parse(JSON.stringify(e.item)); it.id = e.key; items[e.key] = it; });
    var cites = p.citations.filter(function (c) { return c.keys.length; }).map(function (c, i) {
      return { cid: "c" + i, ids: c.keys.slice(), loc: c.loc || {} };
    });
    var cfg = E.normalizeIntext(p.intext);
    var style = B.completeStyle(styleOverride || p.style || B.builtinStyles()[0]);
    if (cfg.mode === "author-year") { style.options.order = "alphabetical"; style.options.label = ""; }
    var order = E.firstAppearanceOrder(cites, items);
    var bib = B.makeBibliography(style, items, order, { yearSuffix: cfg.mode === "author-year", includeDOI: false });
    var comp = E.computeCitations(cites, items, cfg, bib.order, bib.suffix);
    var withKeys = p.citations.filter(function (c) { return c.keys.length; });
    var changes = [];
    comp.citations.forEach(function (r, i) {
      var orig = withKeys[i].text;
      var origNorm = withKeys[i].unicode ? orig.replace(/./g, function (ch) { return SUPMAP[ch] || ch; }) : orig;
      if (r.text !== origNorm) changes.push({ paragraph: withKeys[i].p, original: orig, citador: r.text });
    });
    var bibText = bib.entries.map(function (en) { return B.textOf(en.body || []); });
    return { citations: comp.citations, changes: changes, bibliography: bib, bibText: bibText };
  }

  var api = {
    parseParagraphs: parseParagraphs, paragraphsFromText: paragraphsFromText,
    prepareLibrary: prepareLibrary, findCandidates: findCandidates, findBibliography: findBibliography,
    parseAuthorYearGroup: parseAuthorYearGroup, expandNumbers: expandNumbers,
    plan: plan, preview: preview, setNumbers: setNumbers, setRow: setRow, tableFromList: tableFromList, REF_HEAD: REF_HEAD
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CitadorConvert = api;
})(typeof window !== "undefined" ? window : this);
