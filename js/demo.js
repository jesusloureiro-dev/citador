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

  /** Párrafos del documento de prueba, en orden (como body.paragraphs). */
  function blocks() {
    return Array.prototype.slice.call(docEl.children).filter(function (el) {
      return /^(P|H1|H2|H3|LI)$/.test(el.tagName) && !el.classList.contains("demo-hint");
    });
  }

  /** Rango DOM entre dos posiciones de texto de un elemento. */
  function rangeAt(el, from, to) {
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), pos = 0, n, r = document.createRange(), started = false;
    while ((n = walker.nextNode())) {
      var len = n.nodeValue.length;
      if (!started && from <= pos + len) { r.setStart(n, from - pos); started = true; }
      if (started && to <= pos + len) { r.setEnd(n, to - pos); return r; }
      pos += len;
    }
    return null;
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
        (function walk(n, sup) {
          Array.prototype.forEach.call(n.childNodes, function (c) {
            if (c.nodeType === 3) runs.push({ t: c.nodeValue.replace(/ /g, " "), i: false, b: false, sup: !!sup });
            else if (c.nodeType === 1) walk(c, sup || c.tagName === "SUP");
          });
        })(el, false);
        return { text: runs.map(function (r) { return r.t; }).join(""), runs: runs, style: el.tagName === "P" ? "" : el.tagName };
      });
      return Promise.resolve({ paragraphs: paras, fields: [], wordTexts: paras.map(function (p) { return p.text; }) });
    },
    applyConversion: function (ops, bib) {
      var els = blocks(), n = 0;
      // de atrás hacia delante para que las posiciones no se muevan
      ops.slice().sort(function (a, b) { return b.p - a.p || b.from - a.from; }).forEach(function (op) {
        var el = els[op.p];
        var r = el && rangeAt(el, op.from, op.to);
        if (!r || r.toString() !== op.text) { op.notFound = true; return; }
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
    onSelectionChange: function (cb) { selCb = cb; },
    /** Cargar un manuscrito de prueba: [{text, runs, style}] */
    _loadParagraphs: function (paras) {
      docEl.innerHTML = paras.map(function (p) {
        var tag = /heading|ttulo|^H\d/i.test(p.style || "") ? "h2" : "p";
        var inner = (p.runs && p.runs.length ? p.runs : [{ t: p.text }]).map(function (r) {
          var t = String(r.t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
          if (r.i) t = "<i>" + t + "</i>";
          if (r.sup) t = "<sup>" + t + "</sup>";
          return t;
        }).join("");
        return "<" + tag + ">" + (inner || "<br>") + "</" + tag + ">";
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
