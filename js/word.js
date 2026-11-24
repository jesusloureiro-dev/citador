/*
 * Citador — conexión con Word (Office.js).
 * Cada cita es un control de contenido con etiqueta "CITADOR:C:<id>[:claves]".
 * La bibliografía es un control de contenido con etiqueta "CITADOR:BIB".
 */
(function (root) {
  "use strict";

  var TAG_C = "CITADOR:C:";
  var TAG_BIB = "CITADOR:BIB";
  var MAX_TAG = 64;

  function citationTag(cid, ids) {
    var t = TAG_C + cid;
    var withKeys = t + ":" + (ids || []).join(",");
    return withKeys.length <= MAX_TAG ? withKeys : t;
  }

  function parseTag(tag) {
    if (!tag || tag.indexOf(TAG_C) !== 0) return null;
    var rest = tag.slice(TAG_C.length).split(":");
    return { cid: rest[0], ids: rest[1] ? rest[1].split(",").filter(Boolean) : [] };
  }

  function writeRuns(cc, runs) {
    var first = true;
    runs.forEach(function (r) {
      var range = cc.insertText(r.t, first ? "Replace" : "End");
      range.font.superscript = !!r.sup;
      first = false;
    });
    if (!runs.length) cc.insertText("?", "Replace");
  }

  /**
   * Coloca . , ; : antes o después de cada cita según la configuración (o, al revertir una conversión,
   * según una función (i, antes, después) → {before, after}).
   *
   * Trabaja sobre el texto del párrafo, como la conversión de citas: localiza cada cita en el texto de su
   * párrafo (buscando su texto y comparando cada aparición con el control con compareLocationWith),
   * calcula qué hay que quitar y poner a su lado, y borra exactamente esas apariciones. Lo que se añade se
   * inserta delante o detrás del control entero. Si algo no cuadra, esa cita no se toca.
   * Devuelve {moved, failed, error}.
   */
  function fixPunctuation(ctx, ccs, intext) {
    var E = root.CitadorEngine;
    var fn = typeof intext === "function" ? intext : null;
    var none = { moved: 0, failed: 0 };
    if (!fn && (!intext || !intext.punct || intext.punct === "keep")) return Promise.resolve(none);
    if (!ccs.length) return Promise.resolve(none);
    var items = ccs.map(function (cc, i) {
      var para = cc.parentParagraph, whole = cc.getRange("Whole");
      para.load("text"); whole.load("text");
      return { i: i, cc: cc, para: para, whole: whole };
    });
    var failed = 0, moved = 0;
    function occurrences(text, str) {
      var out = [], k = text.indexOf(str);
      while (str && k >= 0) { out.push(k); k = text.indexOf(str, k + str.length); }
      return out;
    }
    return ctx.sync().then(function () {
      // dónde está cada cita dentro del texto de su párrafo
      items.forEach(function (it) {
        var t = it.whole.text || "";
        if (!t || t.length > 250) { it.skip = true; return; }
        it.hits = it.para.search(t, { matchCase: true });
        it.hits.load("items");
      });
      return ctx.sync();
    }).then(function () {
      items.forEach(function (it) {
        if (it.skip) return;
        it.rels = it.hits.items.map(function (h) { return h.compareLocationWith(it.whole); });
      });
      return ctx.sync();
    }).then(function () {
      items.forEach(function (it) {
        if (it.skip) return;
        var k = -1;
        it.rels.forEach(function (r, j) { if (k < 0 && (r.value === "Equal" || r.value === "Inside" || r.value === "Contains")) k = j; });
        var occ = occurrences(it.para.text || "", it.whole.text);
        if (k < 0 || occ.length !== it.hits.items.length) { it.skip = true; failed++; return; }
        var pt = it.para.text, off = occ[k], end = off + it.whole.text.length;
        var bt = pt.slice(0, off), at = pt.slice(end);
        var r = fn ? fn(it.i, bt, at) : E.punctuate(bt, at, intext);
        if (!r) { it.skip = true; return; }
        it.tail = E.tailDiff(bt, r.before); it.head = E.headDiff(at, r.after);
        // la aparición exacta de lo que hay que borrar: la que acaba justo antes de la cita / empieza justo después
        if (it.tail.del) {
          var oc = occurrences(pt, it.tail.del), ti = oc.indexOf(off - it.tail.del.length);
          if (ti < 0) { it.skip = true; failed++; return; }
          it.tailIdx = ti; it.tailCount = oc.length;
          it.tailHits = it.para.search(it.tail.del, { matchCase: true }); it.tailHits.load("items");
        }
        if (it.head.del) {
          var oh = occurrences(pt, it.head.del), hi = oh.indexOf(end);
          if (hi < 0) { it.skip = true; failed++; return; }
          it.headIdx = hi; it.headCount = oh.length;
          it.headHits = it.para.search(it.head.del, { matchCase: true }); it.headHits.load("items");
        }
      });
      return ctx.sync();
    }).then(function () {
      items.forEach(function (it) {
        if (it.skip || !it.tail) return;
        if (it.tail.del && it.tailHits.items.length !== it.tailCount) { failed++; return; }
        if (it.head.del && it.headHits.items.length !== it.headCount) { failed++; return; }
        if (it.tail.del) it.tailHits.items[it.tailIdx].delete();
        if (it.head.del) it.headHits.items[it.headIdx].delete();
        if (it.tail.ins) { var r1 = it.whole.insertText(it.tail.ins, "Before"); r1.font.superscript = false; }
        if (it.head.ins) { var r2 = it.whole.insertText(it.head.ins, "After"); r2.font.superscript = false; }
        moved++;
      });
      return ctx.sync();
    }).then(function () { return { moved: moved, failed: failed }; },
      function (e) { return { moved: moved, failed: failed || ccs.length, error: (e && (e.message || e.code)) || String(e) }; });
  }

  function footnotesSupported() {
    try { return !!(root.Office && Office.context.requirements.isSetSupported("WordApi", "1.5")); } catch (e) { return false; }
  }

  /**
   * Localiza en Word el rango de cada cita escrita a mano: busca su texto en su párrafo (del cuerpo o de una
   * nota al pie) y elige la aparición más cercana a la posición leída. Si Word cuenta distinto, no arriesga.
   * Devuelve [{op, range | null, why}].
   */
  function locateAll(ctx, ops) {
    var body = ctx.document.body.paragraphs;
    body.load("items/text");
    var needFn = ops.some(function (o) { return o.area === "fn"; });
    var notes = needFn && footnotesSupported() ? ctx.document.body.footnotes : null;
    if (notes) notes.load("items");
    return ctx.sync().then(function () {
      var noteParas = [];
      if (notes) notes.items.forEach(function (nt) { var ps = nt.body.paragraphs; ps.load("items/text"); noteParas.push(ps); });
      return ctx.sync().then(function () {
        var jobs = ops.map(function (op) {
          var coll = op.area === "fn" ? noteParas[op.note] : body;
          if (!coll) return { op: op, why: op.area === "fn" ? "nota al pie (esta versión de Word no deja editarlas desde un complemento)" : "párrafo" };
          var texts = coll.items.map(function (p) { return p.text; });
          var pi = op.area === "fn" ? (op.p < texts.length ? op.p : -1) : alignParagraph(texts, op.p, op.paraText);
          if (pi < 0) return { op: op, why: "párrafo" };
          var t = texts[pi], occ = [], i = t.indexOf(op.text);
          while (i >= 0) { occ.push(i); i = t.indexOf(op.text, i + op.text.length); }
          if (!occ.length) return { op: op, why: "texto" };
          var k = 0, best = Infinity;
          occ.forEach(function (pos, j) { var d = Math.abs(pos - op.from); if (d < best) { best = d; k = j; } });
          var hits = coll.items[pi].search(op.text.length > 250 ? op.text.slice(0, 250) : op.text, { matchCase: true });
          hits.load("items");
          return { op: op, hits: hits, k: k, count: occ.length };
        });
        return ctx.sync().then(function () {
          return jobs.map(function (j) {
            if (!j.hits) return { op: j.op, range: null, why: j.why };
            if (j.hits.items.length !== j.count || !j.hits.items[j.k]) return { op: j.op, range: null, why: "búsqueda" };
            return { op: j.op, range: j.hits.items[j.k] };
          });
        });
      });
    });
  }

  /** Índice del párrafo de Word que corresponde al párrafo p leído del OOXML (normalmente el mismo). */
  function alignParagraph(texts, p, text) {
    function same(a, b) { return String(a || "").replace(/\s+/g, " ").trim() === String(b || "").replace(/\s+/g, " ").trim(); }
    if (text == null) return p < texts.length ? p : -1;
    if (same(texts[p], text)) return p;
    for (var d = 1; d <= 8; d++) {
      if (same(texts[p - d], text)) return p - d;
      if (same(texts[p + d], text)) return p + d;
    }
    return -1;
  }

  var adapter = {
    name: "word",

    /** Recorre el documento, calcula y escribe todas las citas y la bibliografía. */
    refresh: function (compute) {
      return Word.run(function (ctx) {
        var all = ctx.document.contentControls;
        all.load("items/tag,items/text");
        return ctx.sync().then(function () {
          var cits = [], bibs = [];
          all.items.forEach(function (cc) {
            var p = parseTag(cc.tag);
            if (p) cits.push({ cc: cc, cid: p.cid, tagIds: p.ids, text: cc.text });
            else if (cc.tag === TAG_BIB) bibs.push(cc);
          });
          return Promise.resolve(compute(cits.map(function (c) {
            return { cid: c.cid, tagIds: c.tagIds, text: c.text };
          }), bibs.length > 0)).then(function (out) {
            var byCid = {};
            out.citations.forEach(function (c) { byCid[c.cid] = c; });
            var seen = {};
            cits.forEach(function (c) {
              var r = byCid[c.cid];
              if (!r) return;
              // una cita copiada y pegada dentro del mismo documento comparte id: se separa
              if (seen[c.cid] && out.duplicate) {
                var nc = out.duplicate(c.cid);
                c.cc.tag = citationTag(nc, r.ids);
              }
              seen[c.cid] = true;
              var tag = citationTag(c.cid, r.ids);
              if (c.cc.tag !== tag && !out.keepTags) c.cc.tag = tag;
              if (r.text !== c.text || r.force) writeRuns(c.cc, r.runs);
            });
            bibs.forEach(function (b) {
              b.cannotEdit = false;
              b.insertOoxml(out.bibOoxml, "Replace");
            });
            return ctx.sync().then(function () {
              return fixPunctuation(ctx, cits.map(function (c) { return c.cc; }), out.intext);
            }).then(function (pr) {
              if (pr && (pr.failed || pr.error)) console.warn("Citador: puntuación", pr);
              return { citations: cits.length, bibliographies: bibs.length, punct: pr };
            });
          });
        });
      });
    },

    /** Inserta una cita nueva donde está el cursor. Si el cursor está dentro de una cita, devuelve su id. */
    insertCitation: function (cid, ids, placeholder) {
      return Word.run(function (ctx) {
        var sel = ctx.document.getSelection();
        var parent = sel.parentContentControlOrNullObject;
        parent.load("tag");
        var inner = sel.contentControls;
        inner.load("items/tag");
        return ctx.sync().then(function () {
          if (!parent.isNullObject) {
            var p = parseTag(parent.tag);
            if (p) return { mergeInto: p.cid };
            if (parent.tag === TAG_BIB) throw new Error("El cursor está dentro de la bibliografía. Colócalo en el texto.");
          }
          for (var i = 0; i < inner.items.length; i++) {
            var q = parseTag(inner.items[i].tag);
            if (q) return { mergeInto: q.cid };
          }
          var range = sel.insertText(placeholder || "[…]", "End");
          var cc = range.insertContentControl();
          cc.tag = citationTag(cid, ids);
          cc.title = "Cita";
          cc.appearance = "BoundingBox";
          cc.font.superscript = false;
          return ctx.sync().then(function () {
            // dejar el cursor detrás de la cita para seguir escribiendo
            cc.getRange("After").select("Start");
            return ctx.sync().catch(function () { /* no crítico */ });
          }).then(function () { return { inserted: true }; });
        });
      });
    },

    /** Inserta la bibliografía en el cursor (con título opcional). */
    insertBibliography: function (heading) {
      return Word.run(function (ctx) {
        var existing = ctx.document.contentControls.getByTag(TAG_BIB);
        existing.load("items");
        return ctx.sync().then(function () {
          if (existing.items.length) {
            existing.items[0].select("Start");
            return ctx.sync().then(function () { return "exists"; });
          }
          var sel = ctx.document.getSelection();
          var para = sel.paragraphs.getLast();
          para.load("text");
          return ctx.sync().then(function () {
            var target = para.text.trim() === "" ? para : para.insertParagraph("", "After");
            if (heading) {
              target.insertText(heading, "Start");
              target.styleBuiltIn = "Heading1";
              target = target.insertParagraph("", "After");
              target.styleBuiltIn = "Normal";
            }
            var cc = target.getRange("Whole").insertContentControl();
            cc.tag = TAG_BIB;
            cc.title = "Bibliografía";
            cc.appearance = "BoundingBox";
            return ctx.sync().then(function () { return "inserted"; });
          });
        });
      });
    },

    /** Id de la cita en la que está el cursor (o null). */
    getSelectedCitation: function () {
      return Word.run(function (ctx) {
        var sel = ctx.document.getSelection();
        var parent = sel.parentContentControlOrNullObject;
        parent.load("tag");
        var inner = sel.contentControls;
        inner.load("items/tag");
        return ctx.sync().then(function () {
          if (!parent.isNullObject) { var p = parseTag(parent.tag); if (p) return p.cid; }
          for (var i = 0; i < inner.items.length; i++) { var q = parseTag(inner.items[i].tag); if (q) return q.cid; }
          return null;
        });
      });
    },

    deleteCitation: function (cid) {
      return Word.run(function (ctx) {
        var all = ctx.document.contentControls;
        all.load("items/tag");
        return ctx.sync().then(function () {
          all.items.forEach(function (cc) { var p = parseTag(cc.tag); if (p && p.cid === cid) cc.delete(false); });
          return ctx.sync();
        });
      });
    },

    selectCitation: function (cid) {
      return Word.run(function (ctx) {
        var all = ctx.document.contentControls;
        all.load("items/tag");
        return ctx.sync().then(function () {
          for (var i = 0; i < all.items.length; i++) {
            var p = parseTag(all.items[i].tag);
            if (p && p.cid === cid) { all.items[i].select("Select"); break; }
          }
          return ctx.sync();
        });
      });
    },

    /** Convierte citas y bibliografía en texto normal (versión final para la revista). */
    removeCodes: function () {
      return Word.run(function (ctx) {
        var all = ctx.document.contentControls;
        all.load("items/tag");
        return ctx.sync().then(function () {
          var n = 0;
          all.items.forEach(function (cc) {
            if (parseTag(cc.tag) || cc.tag === TAG_BIB) { cc.cannotDelete = false; cc.cannotEdit = false; cc.delete(true); n++; }
          });
          return ctx.sync().then(function () { return n; });
        });
      });
    },

    /**
     * Para convertir citas de otro gestor: OOXML del cuerpo (texto con superíndices) y texto de cada párrafo
     * tal como lo ve Word.
     */
    readForConversion: function () {
      return Word.run(function (ctx) {
        var ox = ctx.document.body.getOoxml();
        var paras = ctx.document.body.paragraphs;
        paras.load("items/text");
        return ctx.sync().then(function () {
          var parsed = root.CitadorConvert.parseParagraphs(ox.value);
          parsed.wordTexts = paras.items.map(function (p) { return p.text; });
          parsed.footnotesSupported = footnotesSupported();
          return parsed;
        });
      });
    },

    /**
     * Aplica la conversión.
     * ops: [{area, note, p, from, to, text, paraText, cid, keys}] (posición según readForConversion)
     * bib: {from, to, replace, fromText, toText} — párrafos de la lista antigua; replace=false la deja y pone la nueva delante.
     * Devuelve {converted, notFound, bibliography}.
     */
    applyConversion: function (ops, bib) {
      return Word.run(function (ctx) {
        return locateAll(ctx, ops).then(function (found) {
          var n = 0;
          found.forEach(function (f) {
            if (!f.range) { f.op.notFound = f.why || true; return; }
            var cc = f.range.insertContentControl();
            cc.tag = citationTag(f.op.cid, f.op.keys);
            cc.title = "Cita";
            cc.appearance = "BoundingBox";
            n++;
          });
          var bibDone = false;
          if (bib) {
            var paras = ctx.document.body.paragraphs;
            paras.load("items/text");
            return ctx.sync().then(function () {
              var texts = paras.items.map(function (p) { return p.text; });
              var a = alignParagraph(texts, bib.from, bib.fromText), b = alignParagraph(texts, bib.to, bib.toText);
              if (a >= 0 && b >= a) {
                var first = paras.items[a];
                var holder = first.insertParagraph("", "Before");
                if (bib.replace) first.getRange("Whole").expandTo(paras.items[b].getRange("Whole")).delete();
                var bc = holder.getRange("Whole").insertContentControl();
                bc.tag = TAG_BIB;
                bc.title = "Bibliografía";
                bc.appearance = "BoundingBox";
                bibDone = true;
              }
              return ctx.sync();
            }).then(function () { return { converted: n, notFound: ops.filter(function (o) { return o.notFound; }).length, bibliography: bibDone }; });
          }
          return ctx.sync().then(function () { return { converted: n, notFound: ops.filter(function (o) { return o.notFound; }).length, bibliography: false }; });
        });
      });
    },

    /** Selecciona en el documento una cita escrita a mano (revisión antes de convertir). */
    selectConversionTarget: function (op) {
      return Word.run(function (ctx) {
        return locateAll(ctx, [op]).then(function (found) {
          if (!found[0].range) return false;
          found[0].range.select();
          return ctx.sync().then(function () { return true; });
        });
      });
    },

    /**
     * Deshace una conversión: cada cita vuelve a su texto original (y superíndice) sin control de contenido,
     * y la bibliografía del Citador se cambia por los párrafos de la lista original.
     * cites: {cid: {text, sup}}; bibParagraphs: [{runs:[{t,i,b,sup}]}] o null.
     */
    revertConversion: function (cites, bibParagraphs) {
      return Word.run(function (ctx) {
        var lists = [ctx.document.body.contentControls];
        var notes = null;
        if (footnotesSupported()) { notes = ctx.document.body.footnotes; notes.load("items"); }
        return ctx.sync().then(function () {
          if (notes) notes.items.forEach(function (nt) { lists.push(nt.body.contentControls); });
          lists.forEach(function (l) { l.load("items/tag"); });
          return ctx.sync();
        }).then(function () {
          var n = 0, bibDone = false, restored = [];
          lists.forEach(function (l) {
            l.items.forEach(function (cc) {
              var tag = cc.tag || "";
              if (tag.indexOf(TAG_C) === 0) {
                var cid = tag.slice(TAG_C.length).split(":")[0];
                var o = cites[cid];
                if (!o) return;
                var r = cc.insertText(o.text, "Replace");
                r.font.superscript = !!o.sup;
                restored.push({ cc: cc, o: o });
                n++;
              } else if (tag === TAG_BIB && bibParagraphs) {
                bibParagraphs.forEach(function (bp) {
                  var np = cc.insertParagraph("", "Before");
                  (bp.runs && bp.runs.length ? bp.runs : [{ t: bp.text || "" }]).forEach(function (run) {
                    if (!run.t) return;
                    var rr = np.insertText(run.t, "End");
                    rr.font.italic = !!run.i; rr.font.bold = !!run.b; rr.font.superscript = !!run.sup;
                  });
                });
                cc.delete(false);
                bibDone = true;
              }
            });
          });
          var E = root.CitadorEngine;
          // espacios y puntuación junto a cada cita, como estaban en el manuscrito; después se quita el control
          return ctx.sync().then(function () {
            return fixPunctuation(ctx, restored.map(function (x) { return x.cc; }), function (i, b, a) {
              var o = restored[i].o;
              return o.pre == null && o.post == null ? null : E.restoreContext(b, a, { pre: o.pre || "", post: o.post || "" });
            });
          }).then(function () {
            restored.forEach(function (x) { x.cc.delete(true); });
            return ctx.sync().then(function () { return { reverted: n, bibliography: bibDone }; });
          });
        });
      });
    },

    onSelectionChange: function (cb) {
      try {
        Office.context.document.addHandlerAsync(Office.EventType.DocumentSelectionChanged, function () { cb(); });
      } catch (e) { /* sin aviso de selección */ }
    }
  };

  root.CitadorWord = { adapter: adapter, parseTag: parseTag, citationTag: citationTag, TAG_C: TAG_C, TAG_BIB: TAG_BIB };
})(window);
