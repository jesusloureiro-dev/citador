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
   * Coloca . , ; : antes o después de cada cita según la configuración.
   * Tres viajes a Word en total: leer el texto vecino, buscar lo que hay que borrar, aplicar.
   */
  function fixPunctuation(ctx, ccs, intext) {
    var E = root.CitadorEngine;
    if (!intext || !intext.punct || intext.punct === "keep" || !ccs.length) return Promise.resolve();
    var probes = ccs.map(function (cc) {
      var para = cc.parentParagraph;
      var before = para.getRange("Start").expandTo(cc.getRange("Before"));
      var after = cc.getRange("After").expandTo(para.getRange("End"));
      before.load("text"); after.load("text");
      return { cc: cc, before: before, after: after };
    });
    return ctx.sync().then(function () {
      var todo = [];
      probes.forEach(function (p) {
        var bt = p.before.text || "", at = p.after.text || "";
        var r = E.punctuate(bt, at, intext);
        if (!r) return;
        var t = E.tailDiff(bt, r.before), h = E.headDiff(at, r.after);
        if (t.del) { p.tailHits = p.before.search(t.del, { matchCase: true }); p.tailHits.load("items"); }
        if (h.del) { p.headHits = p.after.search(h.del, { matchCase: true }); p.headHits.load("items"); }
        p.tail = t; p.head = h;
        todo.push(p);
      });
      if (!todo.length) return null;
      return ctx.sync().then(function () {
        todo.forEach(function (p) {
          // sin coincidencia exacta en el sitio esperado no se toca nada
          if (p.tail.del && !(p.tailHits && p.tailHits.items.length)) return;
          if (p.head.del && !(p.headHits && p.headHits.items.length)) return;
          if (p.tail.del) p.tailHits.items[p.tailHits.items.length - 1].delete();
          if (p.head.del) p.headHits.items[0].delete();
          if (p.tail.ins) { var r1 = p.cc.getRange("Before").insertText(p.tail.ins, "Before"); r1.font.superscript = false; }
          if (p.head.ins) { var r2 = p.cc.getRange("After").insertText(p.head.ins, "After"); r2.font.superscript = false; }
        });
        return ctx.sync();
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
              return fixPunctuation(ctx, cits.map(function (c) { return c.cc; }), out.intext)
                .catch(function (e) { console.warn("Citador: no se pudo ajustar la puntuación", e); });
            }).then(function () {
              return { citations: cits.length, bibliographies: bibs.length };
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
          return parsed;
        });
      });
    },

    /**
     * Aplica la conversión.
     * ops: [{p, from, to, text, cid, keys}] (párrafo y posición según readForConversion)
     * bib: {from, to, replace} — párrafos de la lista antigua; replace=false la deja y pone la nueva delante.
     * Devuelve {converted, notFound, bibliography}.
     */
    applyConversion: function (ops, bib) {
      return Word.run(function (ctx) {
        var paras = ctx.document.body.paragraphs;
        paras.load("items/text");
        return ctx.sync().then(function () {
          var texts = paras.items.map(function (p) { return p.text; });
          var jobs = [];
          ops.forEach(function (op) {
            var pi = alignParagraph(texts, op.p, op.paraText);
            if (pi < 0) { op.notFound = true; return; }
            var t = texts[pi];
            // qué aparición del texto de la cita es (la más cercana a la posición prevista)
            var occ = [], i = t.indexOf(op.text);
            while (i >= 0) { occ.push(i); i = t.indexOf(op.text, i + op.text.length); }
            if (!occ.length) { op.notFound = true; return; }
            var k = 0, best = Infinity;
            occ.forEach(function (pos, j) { var d = Math.abs(pos - op.from); if (d < best) { best = d; k = j; } });
            var hits = paras.items[pi].search(op.text.length > 250 ? op.text.slice(0, 250) : op.text, { matchCase: true });
            hits.load("items");
            jobs.push({ op: op, hits: hits, k: k, count: occ.length });
          });
          return ctx.sync().then(function () {
            var n = 0;
            jobs.forEach(function (j) {
              // si Word cuenta distinto las apariciones, no se arriesga
              if (j.hits.items.length !== j.count || !j.hits.items[j.k]) { j.op.notFound = true; return; }
              var cc = j.hits.items[j.k].insertContentControl();
              cc.tag = citationTag(j.op.cid, j.op.keys);
              cc.title = "Cita";
              cc.appearance = "BoundingBox";
              n++;
            });
            var bibDone = false;
            if (bib) {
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
            }
            return ctx.sync().then(function () {
              return { converted: n, notFound: ops.filter(function (o) { return o.notFound; }).length, bibliography: bibDone };
            });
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
