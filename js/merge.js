/*
 * Citador — fusión de bibliotecas (para sincronizar varios equipos).
 * Una biblioteca sincronizable tiene esta forma:
 *   { items: {key: item}, collections: {id: col}, styles: {id: style},
 *     deleted: {items: {key: ts}, collections: {id: ts}, styles: {id: ts}} }
 * Cada elemento lleva su marca de tiempo (_updated / updated). Gana el cambio más
 * reciente; un borrado gana si es posterior a la última edición.
 */
(function (root) {
  "use strict";

  function stamp(x) {
    if (!x) return 0;
    return x._updated || x.updated || x._added || 0;
  }

  function emptyLib() {
    return { items: {}, collections: {}, styles: {}, deleted: { items: {}, collections: {}, styles: {} } };
  }

  function normalize(l) {
    var out = emptyLib();
    if (!l) return out;
    out.items = l.items || {};
    out.collections = l.collections || {};
    out.styles = l.styles || {};
    var d = l.deleted || {};
    out.deleted = { items: d.items || {}, collections: d.collections || {}, styles: d.styles || {} };
    return out;
  }

  function mergeMap(a, b, delA, delB) {
    var out = {}, del = {};
    Object.keys(delA).forEach(function (k) { del[k] = delA[k]; });
    Object.keys(delB).forEach(function (k) { del[k] = Math.max(del[k] || 0, delB[k]); });
    var keys = {};
    Object.keys(a).forEach(function (k) { keys[k] = 1; });
    Object.keys(b).forEach(function (k) { keys[k] = 1; });
    Object.keys(keys).forEach(function (k) {
      var x = a[k], y = b[k];
      var win = !x ? y : !y ? x : (stamp(y) > stamp(x) ? y : x);
      if (del[k] && del[k] >= stamp(win)) return;   // borrado posterior
      if (del[k]) delete del[k];                     // editado después de borrarse: revive
      out[k] = win;
    });
    return { map: out, deleted: del };
  }

  /** Fusiona dos bibliotecas. No modifica las entradas. */
  function merge(la, lb) {
    var a = normalize(la), b = normalize(lb);
    var it = mergeMap(a.items, b.items, a.deleted.items, b.deleted.items);
    var co = mergeMap(a.collections, b.collections, a.deleted.collections, b.deleted.collections);
    var st = mergeMap(a.styles, b.styles, a.deleted.styles, b.deleted.styles);
    // las colecciones no apuntan a referencias borradas
    Object.keys(co.map).forEach(function (id) {
      var c = co.map[id];
      var keys = (c.keys || []).filter(function (k) { return it.map[k]; });
      if (keys.length !== (c.keys || []).length) { co.map[id] = JSON.parse(JSON.stringify(c)); co.map[id].keys = keys; }
    });
    return {
      items: it.map, collections: co.map, styles: st.map,
      deleted: { items: it.deleted, collections: co.deleted, styles: st.deleted }
    };
  }

  /** Huella para saber si dos bibliotecas son iguales sin compararlas enteras. */
  function fingerprint(l) {
    l = normalize(l);
    function part(m) { return Object.keys(m).sort().map(function (k) { return k + ":" + stamp(m[k]); }).join(","); }
    function dpart(m) { return Object.keys(m).sort().map(function (k) { return k + ":" + m[k]; }).join(","); }
    return [part(l.items), part(l.collections), part(l.styles), dpart(l.deleted.items), dpart(l.deleted.collections), dpart(l.deleted.styles)].join("|");
  }

  var api = { merge: merge, fingerprint: fingerprint, emptyLib: emptyLib, normalize: normalize, stamp: stamp };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CitadorMerge = api;
})(typeof window !== "undefined" ? window : this);
