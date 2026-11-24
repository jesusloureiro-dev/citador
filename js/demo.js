/*
 * Citador — modo de prueba en el navegador (taskpane.html?demo=1).
 * Simula un documento de Word para probar el panel sin instalar nada.
 */
(function (root) {
  "use strict";
  var W = root.CitadorWord;
  var docEl, lastRange = null;

  function setup() {
    document.body.classList.add("demo");
    docEl = document.createElement("article");
    docEl.className = "demo-doc";
    docEl.contentEditable = "true";
    docEl.spellcheck = false;
    docEl.innerHTML =
      "<p class='demo-hint'>Documento de prueba: haz clic donde quieras citar y usa el panel.</p>" +
      "<h1>Introducción</h1>" +
      "<p>La hipertensión arterial sigue siendo el principal factor de riesgo cardiovascular modificable. " +
      "Las combinaciones a dosis bajas de cuatro fármacos han mostrado reducciones de la presión arterial mayores que la monoterapia.</p>" +
      "<p>En pacientes con insuficiencia cardiaca, los inhibidores del SGLT2 reducen las hospitalizaciones.</p><p><br></p>";
    document.body.appendChild(docEl);
    document.addEventListener("selectionchange", function () {
      var s = window.getSelection();
      if (s.rangeCount && docEl.contains(s.anchorNode)) {
        lastRange = s.getRangeAt(0).cloneRange();
        if (selCb) selCb();
      }
    });
  }

  var selCb = null;

  function runHtml(r) {
    var t = String(r.t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
    if (r.i) t = "<i>" + t + "</i>";
    if (r.b) t = "<b>" + t + "</b>";
    if (r.sup) t = "<sup>" + t + "</sup>";
    return t;
  }

  /** Párrafos del documento de prueba, en orden (como body.paragraphs). */
  function blocks() {
    return Array.prototype.slice.call(docEl.children).filter(function (el) {
      return /^(P|H1|H2|H3|LI)$/.test(el.tagName) && !el.classList.contains("demo-hint");
    });
  }

  /** Rango DOM entre dos posiciones de texto de un elemento (empieza en el nodo donde empieza el texto). */
  function rangeAt(el, from, to) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), pos = 0, n, nodes = [];
    while ((n = walker.nextNode())) { nodes.push({ n: n, s: pos, e: pos + n.nodeValue.length }); pos += n.nodeValue.length; }
    var a = nodes.filter(function (x) { return from >= x.s && from < x.e; })[0];
    var b = nodes.filter(function (x) { return to > x.s && to <= x.e; })[0];
    if (!a || !b) return null;
    var r = document.createRange();
    r.setStart(a.n, from - a.s); r.setEnd(b.n, to - b.s);
    return r;
  }

  function ccs() { return Array.prototype.slice.call(docEl.querySelectorAll("[data-tag]")); }

  function currentCc() {
    if (!lastRange) return null;
    var n = lastRange.startContainer;
    while (n && n !== docEl) {
      if (n.nodeType === 1 && n.dataset && n.dataset.tag) return n;
      n = n.parentNode;
    }
    return null;
  }

  function runsHtml(runs) {
    return runs.map(function (r) {
      var t = String(r.t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
      if (r.i) t = "<i>" + t + "</i>";
      if (r.b) t = "<b>" + t + "</b>";
      if (r.sc) t = "<span style='font-variant:small-caps'>" + t + "</span>";
      if (r.sup) t = "<sup>" + t + "</sup>";
      return t;
    }).join("");
  }

  function textNode(el, side) {
    var n = side === "before" ? el.previousSibling : el.nextSibling;
    if (n && n.nodeType === 3) return n;
    var t = document.createTextNode("");
    el.parentNode.insertBefore(t, side === "before" ? el : el.nextSibling);
    return t;
  }

  function punctDom(el, intext) {
    var b = textNode(el, "before"), a = textNode(el, "after");
    var r = window.CitadorEngine.punctuate(b.nodeValue.replace(/\u00a0/g, " "), a.nodeValue.replace(/\u00a0/g, " "), intext);
    if (!r) return;
    b.nodeValue = r.before.replace(/ $/, "\u00a0");
    a.nodeValue = r.after;
  }

  var adapter = {
    name: "demo",
    refresh: function (compute) {
      var list = ccs();
      var cits = [], bibs = [];
      list.forEach(function (el) {
        var p = W.parseTag(el.dataset.tag);
        if (p) cits.push({ el: el, cid: p.cid, tagIds: p.ids, text: el.textContent });
        else if (el.dataset.tag === W.TAG_BIB) bibs.push(el);
      });
      return Promise.resolve(compute(cits.map(function (c) { return { cid: c.cid, tagIds: c.tagIds, text: c.text }; }), bibs.length > 0))
        .then(function (out) {
          var by = {};
          out.citations.forEach(function (c) { by[c.cid] = c; });
          cits.forEach(function (c) {
            var r = by[c.cid]; if (!r) return;
            c.el.dataset.tag = W.citationTag(c.cid, r.ids);
            c.el.innerHTML = runsHtml(r.runs);
          });
          if (out.intext) cits.forEach(function (c) { punctDom(c.el, out.intext); });
          bibs.forEach(function (b) {
            var L = out.bibLayout;
            if (!L || !L.paragraphs.length) { b.innerHTML = "<p><i>La bibliografía aparecerá aquí cuando insertes citas.</i></p>"; return; }
            b.innerHTML = L.paragraphs.map(function (p) {
              var cls = L.layout === "label" ? "lbl" : L.layout === "hanging" ? "hang" : "";
              return "<p class='" + cls + "'>" + (L.layout === "label" ? "<span class='n'>" + p.label + "</span>" : "") + "<span>" + runsHtml(p.body) + "</span></p>";
            }).join("");
          });
          return { citations: cits.length, bibliographies: bibs.length };
        });
    },
    insertCitation: function (cid, ids, placeholder) {
      var cur = currentCc();
      if (cur) {
        var p = W.parseTag(cur.dataset.tag);
        if (p) return Promise.resolve({ mergeInto: p.cid });
        return Promise.reject(new Error("El cursor está dentro de la bibliografía. Colócalo en el texto."));
      }
      var span = document.createElement("span");
      span.className = "cc";
      span.contentEditable = "false";
      span.dataset.tag = W.citationTag(cid, ids);
      span.textContent = placeholder || "[…]";
      if (lastRange && docEl.contains(lastRange.startContainer)) {
        var r = lastRange.cloneRange();
        r.collapse(false);
        r.insertNode(span);
      } else {
        docEl.querySelector("p:last-of-type").appendChild(span);
      }
      var after = document.createRange();
      after.setStartAfter(span); after.collapse(true);
      lastRange = after;
      return Promise.resolve({ inserted: true });
    },
    insertBibliography: function (heading) {
      if (docEl.querySelector("[data-tag='" + W.TAG_BIB + "']")) return Promise.resolve("exists");
      if (heading) { var h = document.createElement("h1"); h.textContent = heading; docEl.appendChild(h); }
      var d = document.createElement("div");
      d.className = "cc cc-bib";
      d.contentEditable = "false";
      d.dataset.tag = W.TAG_BIB;
      docEl.appendChild(d);
      return Promise.resolve("inserted");
    },
    getSelectedCitation: function () {
      var cur = currentCc();
      var p = cur ? W.parseTag(cur.dataset.tag) : null;
      return Promise.resolve(p ? p.cid : null);
    },
    deleteCitation: function (cid) {
      ccs().forEach(function (el) { var p = W.parseTag(el.dataset.tag); if (p && p.cid === cid) el.remove(); });
      lastRange = null;
      return Promise.resolve();
    },
    selectCitation: function () { return Promise.resolve(); },
    removeCodes: function () {
      var n = 0;
      ccs().forEach(function (el) {
        var frag = document.createDocumentFragment();
        while (el.firstChild) frag.appendChild(el.firstChild);
        el.parentNode.replaceChild(frag, el); n++;
      });
      return Promise.resolve(n);
    },
    readForConversion: function () {
      var paras = blocks().map(function (el) {
        var runs = [];
        (function walk(n, sup, cc) {
          Array.prototype.forEach.call(n.childNodes, function (c) {
            if (c.nodeType === 3) { var r = { t: c.nodeValue, i: false, b: false, sup: !!sup }; if (cc) r.cc = true; runs.push(r); }
            else if (c.nodeType === 1) walk(c, sup || c.tagName === "SUP", cc || (c.classList && c.classList.contains("cc")));
          });
        })(el, false, false);
        return { text: runs.map(function (r) { return r.t; }).join(""), runs: runs, style: el.tagName === "P" ? "" : el.tagName,
          inTable: el.hasAttribute("data-intable"), numbered: el.hasAttribute("data-numbered") };
      });
      return Promise.resolve({ paragraphs: paras, notes: [], fields: [], wordTexts: paras.map(function (p) { return p.text; }) });
    },
    applyConversion: function (ops, bib) {
      var els = blocks(), n = 0;
      // de atrás hacia delante para que las posiciones no se muevan
      ops.slice().sort(function (a, b) { return b.p - a.p || b.from - a.from; }).forEach(function (op) {
        if (op.area === "fn") { op.notFound = "nota al pie"; return; }
        var el = els[op.p];
        var r = el && rangeAt(el, op.from, op.to);
        if (!r || r.toString() !== op.text) { op.notFound = true; return; }
        // superíndice entero: se envuelve el <sup> (no se deja un <sup> vacío)
        var anc = r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer;
        if (anc && anc.tagName === "SUP" && anc.textContent === op.text) r.selectNode(anc);
        var span = document.createElement("span");
        span.className = "cc"; span.contentEditable = "false";
        span.dataset.tag = W.citationTag(op.cid, op.keys);
        span.appendChild(r.extractContents());
        r.insertNode(span);
        n++;
      });
      var done = false;
      if (bib && els[bib.from]) {
        var d = document.createElement("div");
        d.className = "cc cc-bib"; d.contentEditable = "false"; d.dataset.tag = W.TAG_BIB;
        els[bib.from].parentNode.insertBefore(d, els[bib.from]);
        if (bib.replace) for (var i = bib.from; i <= bib.to; i++) els[i].remove();
        done = true;
      }
      return Promise.resolve({ converted: n, notFound: ops.filter(function (o) { return o.notFound; }).length, bibliography: done });
    },
    selectConversionTarget: function (op) {
      var el = blocks()[op.p];
      var r = el && rangeAt(el, op.from, op.to);
      if (!r || r.toString() !== op.text) return Promise.resolve(false);
      var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      el.scrollIntoView({ block: "center" });
      return Promise.resolve(true);
    },
    revertConversion: function (cites, bibParagraphs) {
      var n = 0, done = false;
      Array.prototype.slice.call(docEl.querySelectorAll(".cc")).forEach(function (span) {
        var tag = span.dataset.tag || "";
        if (tag.indexOf(W.TAG_C) === 0) {
          var o = cites[tag.slice(W.TAG_C.length).split(":")[0]];
          if (!o) return;
          if (o.pre != null || o.post != null) {
            var b = textNode(span, "before"), a = textNode(span, "after");
            var rc = window.CitadorEngine.restoreContext(b.nodeValue.replace(/\u00a0/g, " "), a.nodeValue.replace(/\u00a0/g, " "), { pre: o.pre || "", post: o.post || "" });
            if (rc) { b.nodeValue = rc.before; a.nodeValue = rc.after; }
          }
          var node = document.createTextNode(o.text);
          if (o.sup) { var sup = document.createElement("sup"); sup.appendChild(node); node = sup; }
          span.parentNode.replaceChild(node, span);
          n++;
        } else if (tag === W.TAG_BIB && bibParagraphs) {
          bibParagraphs.forEach(function (bp) {
            var pEl = document.createElement("p");
            pEl.innerHTML = (bp.runs && bp.runs.length ? bp.runs : [{ t: bp.text || "" }]).map(runHtml).join("") || "<br>";
            span.parentNode.insertBefore(pEl, span);
          });
          span.remove();
          done = true;
        }
      });
      return Promise.resolve({ reverted: n, bibliography: done });
    },
    onSelectionChange: function (cb) { selCb = cb; },
    /** Cargar un manuscrito de prueba: [{text, runs, style, inTable}] */
    _loadParagraphs: function (paras) {
      docEl.innerHTML = paras.map(function (p) {
        var tag = /heading|ttulo|^H\d/i.test(p.style || "") ? "h2" : "p";
        var inner = (p.runs && p.runs.length ? p.runs : [{ t: p.text }]).map(runHtml).join("");
        return "<" + tag + (p.inTable ? " data-intable" : "") + (p.numbered ? " data-numbered" : "") + ">" + (inner || "<br>") + "</" + tag + ">";
      }).join("");
    },
    // para las pruebas automáticas
    _select: function (el) {
      var r = document.createRange();
      r.selectNodeContents(el); r.collapse(false);
      lastRange = r;
      if (selCb) selCb();
    },
    _docEl: function () { return docEl; }
  };

  root.CitadorDemo = { setup: setup, adapter: adapter };
})(window);
