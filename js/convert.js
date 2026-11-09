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
   * Devuelve [{text, runs:[{t, i, b, sup}], style}] en el orden de body.paragraphs de Word.
   * Acepta document.xml o el paquete plano que devuelve body.getOoxml().
   * Se saltan cuadros de texto, alternativas de compatibilidad, texto borrado y códigos de campo.
   * fields: lista de campos de otros gestores que siguen vivos (ADDIN EN.CITE, ZOTERO_ITEM, CSL_CITATION…).
   */
  function parseParagraphs(xml) {
    var start = xml.indexOf("<w:body"), end = xml.lastIndexOf("</w:body>");
    var body = start >= 0 ? xml.slice(start, end > start ? end : xml.length) : xml;
    var re = /<(\/?)([A-Za-z][\w.-]*:[\w.-]+|[A-Za-z][\w.-]*)((?:\s+[^>]*?)?)(\/?)>|([^<]+)/g;
    var paras = [], fields = [];
    var p = null, run = null, skip = 0, skipTag = [], inT = false, inInstr = false, instr = "";
    var depthP = 0;
    var SKIP = { "w:txbxContent": 1, "mc:Fallback": 1, "w:delText": 1, "w:del": 1, "w:moveFrom": 1 };
    var m;
    function attr(a, name) { var r = new RegExp(name + "=\"([^\"]*)\"").exec(a || ""); return r ? r[1] : null; }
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
      if (tag === "w:p") {
        if (closing) {
          depthP--;
          if (p && depthP === 0) { finishPara(p); paras.push(p); p = null; }
        } else if (selfClose) {
          if (depthP === 0) paras.push({ text: "", runs: [], style: "" });
        } else {
          depthP++;
          if (depthP === 1) p = { text: "", runs: [], style: "" };
        }
        continue;
      }
      if (!p) continue;
      if (tag === "w:pStyle" && !closing) { p.style = attr(attrs, "w:val") || ""; continue; }
      if (tag === "w:r") {
        if (closing) { if (run && run.t) p.runs.push(run); run = null; }
        else if (!selfClose) run = { t: "", i: false, b: false, sup: false };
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
          if (fm) fields.push({ paragraph: paras.length, kind: fm[1] });
        }
        continue;
      }
      if ((tag === "w:tab") && !closing) { run.t += "\t"; continue; }
      if ((tag === "w:br" || tag === "w:cr") && !closing) { run.t += "\n"; continue; }
      if (tag === "w:noBreakHyphen" && !closing) { run.t += "-"; continue; }
    }
    return { paragraphs: paras, fields: fields };
  }

  function finishPara(p) {
    // unir tramos con el mismo formato
    var out = [];
    p.runs.forEach(function (r) {
      var last = out[out.length - 1];
      if (last && last.i === r.i && last.b === r.b && last.sup === r.sup) last.t += r.t;
      else out.push({ t: r.t, i: r.i, b: r.b, sup: r.sup });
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
      var n = withRef ? (parseInt(src.manuscriptRef, 10) || null) : i + 1;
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
      return { key: e.key, item: it, n: n, original: original, surnames: surnames, second: f2 ? normWords(f2) : "", years: years };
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

  /** Cada cita candidata: {p, from, to, text, kind, parts | nums, sup} */
  function findCandidates(paras, from, to, maxRef) {
    var out = [];
    for (var pi = from; pi < to; pi++) {
      var para = paras[pi], text = para.text;
      if (!text || REF_HEAD.test(text)) continue;
      var m, re;
      // autor-año entre paréntesis (también varias referencias separadas por «;»)
      re = /\(([^()]{4,400})\)/g;
      while ((m = re.exec(text))) {
        var parts = parseAuthorYearGroup(m[1]);
        if (parts) out.push({ p: pi, from: m.index, to: m.index + m[0].length, text: m[0], kind: "author-year", parts: parts });
      }
      // números entre corchetes o paréntesis
      re = /([\[(])\s*(\d{1,4}(?:\s*[-–—,]\s*\d{1,4})*)\s*([\])])/g;
      while ((m = re.exec(text))) {
        if ((m[1] === "[") !== (m[3] === "]")) continue;
        var nums = expandNumbers(m[2]);
        if (!nums || nums.some(function (n) { return n < 1 || n > maxRef; })) continue;
        // (2024), (n=5)… : un solo número de 4 cifras entre paréntesis es un año
        if (m[1] === "(" && /^\d{4}$/.test(m[2].trim())) continue;
        var prevC = text.charAt(m.index - 1);
        if (m[1] === "(" && /[A-Za-z0-9=<>±]/.test(prevC)) continue;   // «Table(1)», «x(2)»…
        out.push({ p: pi, from: m.index, to: m.index + m[0].length, text: m[0], kind: m[1] === "[" ? "brackets" : "parens", nums: nums });
      }
      // superíndices: con formato de superíndice o con caracteres ¹²³
      var pos = 0;
      para.runs.forEach(function (r, ri) {
        var start = pos;
        pos += r.t.length;
        if (!r.sup) return;
        var t = r.t;
        var mm = /^(\s*)(\d{1,4}(?:\s*[-–—,]\s*\d{1,4})*)(\s*)$/.exec(t);
        if (!mm) return;
        var nums2 = expandNumbers(mm[2]);
        if (!nums2 || nums2.some(function (n) { return n < 1 || n > maxRef; })) return;
        var before = text.slice(0, start + mm[1].length);
        if (/\d$/.test(before)) return;                                   // 10⁹
        if (/(^|[\s(\/·])(?:[cmkµμnd]?m|ft|in)$/.test(before) && /^[23]$/.test(mm[2])) return; // m², cm³
        var f = start + mm[1].length;
        out.push({ p: pi, from: f, to: f + mm[2].length, text: mm[2], kind: "sup", nums: nums2, sup: true });
      });
      re = /[⁰¹²³⁴⁵⁶⁷⁸⁹](?:[⁰¹²³⁴⁵⁶⁷⁸⁹⁻˒,]*[⁰¹²³⁴⁵⁶⁷⁸⁹])?/g;
      while ((m = re.exec(text))) {
        var plain = m[0].replace(/./g, function (c) { return SUPMAP[c] || c; });
        var nums3 = expandNumbers(plain);
        if (!nums3 || nums3.some(function (n) { return n < 1 || n > maxRef; })) continue;
        var bf = text.slice(0, m.index);
        if (/\d$/.test(bf) || (/(^|[\s(\/·])(?:[cmkµμnd]?m|ft|in)$/.test(bf) && /^[23]$/.test(plain))) continue;
        out.push({ p: pi, from: m.index, to: m.index + m[0].length, text: m[0], kind: "sup", nums: nums3, sup: true, unicode: true });
      }
    }
    return out;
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
            hits.sort(function (x, y) { return (x.n || 0) - (y.n || 0); });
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
  function detectPunct(paras, cites) {
    var votes = { before: 0, after: 0 };
    cites.forEach(function (c) {
      var t = paras[c.p].text;
      var pre = t.slice(0, c.from), post = t.slice(c.to);
      if (/^\s*[.,]/.test(post)) votes.before++;
      else if (/[A-Za-zÀ-ÿ0-9)\]%][.,]\s*$/.test(pre) && !/\bal\.\s*$/.test(pre)) votes.after++;
    });
    if (votes.before && !votes.after) return "before";
    if (votes.after && !votes.before) return "after";
    return "keep";
  }

  function intextConfig(kind, cites, paras, parseIntextCore) {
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
    cfg.punct = detectPunct(paras, cites);
    cfg.autoFromStyle = true;
    return cfg;
  }

  // ---------------------------------------------------------------------------
  // 7. Todo junto
  // ---------------------------------------------------------------------------
  /**
   * paras: resultado de parseParagraphs (o paragraphsFromText).
   * entries: [{key, item}] — la biblioteca del manuscrito.
   * deps: {parseIntextCore, inferStyle, E (motor), B (bibliografía)} opcionales.
   */
  function plan(parsed, entries, deps) {
    deps = deps || {};
    var paras = parsed.paragraphs || parsed;
    var lib = prepareLibrary(entries);
    var maxRef = lib.reduce(function (m, e) { return Math.max(m, e.n || 0); }, 0) || lib.length;
    var start = bodyStart(paras);
    var bib = findBibliography(paras, lib, start);
    var end = bib ? (bib.heading >= 0 ? bib.heading : bib.from) : paras.length;
    var all = findCandidates(paras, start, end, maxRef);

    // estilo dominante: autor-año o numérico (y de qué tipo)
    var count = { "author-year": 0, brackets: 0, parens: 0, sup: 0 };
    all.forEach(function (c) { count[c.kind]++; });
    var kind = Object.keys(count).sort(function (a, b) { return count[b] - count[a]; })[0];
    if (!count[kind]) kind = null;
    var cites = all.filter(function (c) { return c.kind === kind; });
    // no solapar (p. ej. superíndice dentro de un paréntesis)
    cites.sort(function (a, b) { return a.p - b.p || a.from - b.from; });
    cites = cites.filter(function (c, i) { var prev = cites[i - 1]; return !prev || prev.p !== c.p || prev.to <= c.from; });

    var problems = matchCandidates(cites, lib);
    var ok = cites.filter(function (c) { return c.keys.length && !c.missing.length; });
    var partial = cites.filter(function (c) { return c.keys.length && c.missing.length; });
    var used = {};
    cites.forEach(function (c) { c.keys.forEach(function (k) { used[k] = true; }); });
    var uncited = lib.filter(function (e) { return !used[e.key]; }).map(function (e) { return e.key; });

    var intext = kind ? intextConfig(kind, cites, paras, deps.parseIntextCore) : null;

    // título, revista y URL tal como los escribió el manuscrito (si solo cambian mayúsculas)
    var adopted = 0;
    if (bib) {
      var byK = {};
      lib.forEach(function (e) { byK[e.key] = e; });
      bib.entries.forEach(function (x) {
        if (x.key && adoptManuscriptForms(byK[x.key].item, x.text)) adopted++;
      });
    }

    // estilo de bibliografía deducido de la propia lista del manuscrito
    var style = null, styleReport = null;
    if (bib && deps.inferStyle && intext) {
      var byKey = {};
      lib.forEach(function (e) { byKey[e.key] = e.item; });
      var pairs = bib.entries.filter(function (x) { return x.key; }).slice(0, 25).map(function (x) {
        var it = JSON.parse(JSON.stringify(byKey[x.key])); it.id = x.key;
        return { text: x.text, runs: x.runs, item: it };
      });
      try {
        var r = deps.inferStyle(pairs, deps.E ? deps.E.normalizeIntext(intext) : intext, deps.styleName || "Estilo del manuscrito");
        style = r.style; styleReport = r.report;
      } catch (e) { styleReport = { error: String(e && e.message || e) }; }
    }

    return {
      kind: kind, intext: intext, style: style, styleReport: styleReport,
      adopted: adopted,
      citations: cites, ok: ok.length, partial: partial.length, unmatched: cites.filter(function (c) { return !c.keys.length; }).length,
      problems: problems, uncited: uncited, bibliography: bib, fields: parsed.fields || [],
      library: lib, bodyStart: start, otherKinds: count
    };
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
    plan: plan, preview: preview, REF_HEAD: REF_HEAD
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CitadorConvert = api;
})(typeof window !== "undefined" ? window : this);
