/*
 * Citador — ID estable de registro `srb-id/1` (arquitectura_comun.md §3.1, CONGELADO).
 * Copia exacta del algoritmo común: no cambiar sin pasar a `srb-id/2`.
 */
(function (root) {
  "use strict";

  var ALGORITHM = "srb-id/1";
  var ID_RE = /^R[0-9A-Z]{7}$/;

  function norm(s) { return String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }

  // FNV-1a 32 bits sobre unidades UTF-16
  function fnv(s) {
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    var out = (h >>> 0).toString(36).toUpperCase();
    while (out.length < 7) out = "0" + out;
    return out;
  }

  function cleanDoi(d) { return String(d || "").toLowerCase().replace(/^\s*(doi:\s*)?(https?:\/\/(dx\.)?doi\.org\/)?/, "").trim(); }

  function recKey(titulo, codigo, doi) {
    return cleanDoi(doi) ? "doi:" + cleanDoi(doi)
      : "t:" + norm(titulo).replace(/[^a-z0-9]+/g, " ").trim() + "|" + norm(codigo).replace(/\s+/g, "");
  }

  function recId(titulo, codigo, doi) { return "R" + fnv(recKey(titulo, codigo, doi)); }

  /** ID que trae un registro importado (campo id, srb.id o nota «srb-id: R…»). */
  function importedId(item) {
    if (!item) return null;
    if (item.srb && ID_RE.test(String(item.srb.id || ""))) return item.srb.id;
    if (ID_RE.test(String(item.id || ""))) return item.id;
    var m = /srb-id:\s*(R[0-9A-Z]{7})\b/.exec(String(item.note || ""));
    return m ? m[1] : null;
  }

  /** Calcula el ID de una referencia CSL (código del abstract en srb.code, si existe). */
  function forItem(item) {
    var code = item && item.srb && item.srb.code ? item.srb.code : "";
    return recId(item && item.title, code, item && item.DOI);
  }

  /**
   * Asegura que la referencia lleva su ID en item.srb.id.
   * - Si vino importado (Screener, Repositorio, otro gestor), se conserva siempre.
   * - Si se calculó, se recalcula cuando cambian DOI, título o código.
   * Devuelve true si ha cambiado algo.
   */
  function ensure(item) {
    if (!item) return false;
    var srb = item.srb && typeof item.srb === "object" ? item.srb : null;
    if (srb && srb.idOrigin === "import" && ID_RE.test(String(srb.id || ""))) return false;
    if (!srb || !srb.idOrigin) {
      var imp = importedId(item);
      if (imp) {
        item.srb = Object.assign({}, srb || {}, { id: imp, idOrigin: "import" });
        return true;
      }
    }
    var id = forItem(item);
    if (srb && srb.id === id && srb.idOrigin === "calculated") return false;
    item.srb = Object.assign({}, srb || {}, { id: id, idOrigin: "calculated" });
    return true;
  }

  function of(item) { return item && item.srb && item.srb.id ? item.srb.id : (item ? forItem(item) : null); }

  var api = { ALGORITHM: ALGORITHM, ID_RE: ID_RE, recKey: recKey, recId: recId, cleanDoi: cleanDoi, importedId: importedId, forItem: forItem, ensure: ensure, of: of };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CitadorSrbId = api;
})(typeof window !== "undefined" ? window : this);
