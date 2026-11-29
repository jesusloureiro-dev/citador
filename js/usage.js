/*
 * Citador — espacio que ocupa la biblioteca.
 *
 * Dos cifras distintas:
 *  - Mi biblioteca personal: se guarda en el almacenamiento del navegador (localStorage), que cada
 *    navegador limita a unos 5 MB por sitio. Es la que puede llenarse.
 *  - La biblioteca de este documento: va dentro del .docx. Es informativa: no cuenta para ese límite.
 *
 * El tamaño se calcula sobre la biblioteca serializada (JSON) y es aproximado: cada navegador cuenta el
 * espacio a su manera (Chrome y Edge cuentan caracteres; otros, bytes).
 */
(function (root) {
  "use strict";

  var QUOTA = 5 * 1024 * 1024;      // ≈5 MB por sitio
  var WARN = 0.7, DANGER = 0.9;

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }

  /** Tamaño legible: «850 kB», «1,8 MB». */
  function fmtSize(n) {
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)).toLocaleString("es-ES") + " kB";
    return (n / (1024 * 1024)).toLocaleString("es-ES", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " MB";
  }

  /** Todo lo que este sitio tiene guardado en el navegador (claves y valores), en caracteres. */
  function storageUsed() {
    try {
      var t = 0;
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        t += k.length + (localStorage.getItem(k) || "").length;
      }
      return t;
    } catch (e) { return null; }
  }

  /** Mi biblioteca personal: {count, size, used, pct, level}. */
  function personal(S) {
    var lib = S.snapshot();
    var count = Object.keys(lib.items || {}).length;
    var size = JSON.stringify(lib).length;
    var used = storageUsed();
    // el porcentaje se calcula sobre todo lo guardado por el sitio, que es lo que llena el espacio
    var basis = used == null ? size : Math.max(used, size);
    var pct = basis / QUOTA;
    return { count: count, size: size, used: basis, pct: pct, level: pct >= DANGER ? "danger" : pct >= WARN ? "warn" : "ok", available: used != null };
  }

  /** La biblioteca de este documento: {count, size} (lo que ocupan los datos del Citador dentro del .docx). */
  function documentUsage(S, doc) {
    if (!doc) return null;
    var count = Object.keys(doc.items || {}).length;
    var xml = S.toXml(doc);
    var size;
    try { size = new Blob([xml]).size; } catch (e) { size = xml.length; }
    return { count: count, size: size };
  }

  function plural(n, a, b) { return n.toLocaleString("es-ES") + " " + (n === 1 ? a : b); }

  /**
   * Pinta el indicador en `el`.
   * opts: {S, doc (opcional), onExport (función para «Exportar copia»)}
   */
  function render(el, opts) {
    if (!el) return;
    var p = personal(opts.S);
    var pctTxt = Math.min(100, Math.round(p.pct * 100)) + " %";
    var html =
      "<div class='usage'>" +
      "<div class='usagehead'><strong>Mi biblioteca personal</strong><span class='muted'>en este navegador</span></div>" +
      "<div class='usagebar lvl-" + p.level + "' role='progressbar' aria-valuemin='0' aria-valuemax='100' aria-valuenow='" + Math.round(p.pct * 100) + "' aria-label='Espacio usado por la biblioteca personal'>" +
      "<span style='width:" + Math.min(100, Math.max(1, p.pct * 100)).toFixed(1) + "%'></span></div>" +
      "<p class='usagetxt'>" + plural(p.count, "referencia", "referencias") + " · " + fmtSize(p.size) + " · " + pctTxt + " del espacio (aprox.)</p>";
    if (p.level !== "ok") {
      html += "<div class='usagewarn lvl-" + p.level + "'><p>" + (p.level === "danger"
        ? "La biblioteca está casi llena: el navegador admite unos 5 MB y, si se llena, las referencias nuevas no se guardarán. Exporta una copia y borra lo que no uses."
        : "La biblioteca ocupa más del 70 % del espacio del navegador (unos 5 MB). Conviene exportar una copia.") +
        "</p><button type='button' class='secondary small' data-usage-export>Exportar copia</button></div>";
    }
    var d = documentUsage(opts.S, opts.doc);
    if (d) {
      html += "<div class='usagehead doc'><strong>Biblioteca de este documento</strong><span class='muted'>dentro del .docx</span></div>" +
        "<p class='usagetxt'>" + plural(d.count, "referencia", "referencias") + " · " + fmtSize(d.size) +
        "</p><p class='hint'>Viaja dentro del archivo de Word y no cuenta para el límite del navegador.</p>";
    }
    html += "<p class='hint'>Tamaños aproximados: cada navegador cuenta el espacio a su manera.</p></div>";
    el.innerHTML = html;
    var b = el.querySelector("[data-usage-export]");
    if (b && opts.onExport) b.onclick = opts.onExport;
  }

  var api = { render: render, personal: personal, documentUsage: documentUsage, fmtSize: fmtSize, QUOTA: QUOTA, WARN: WARN, DANGER: DANGER };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CitadorUsage = api;
})(typeof window !== "undefined" ? window : this);
