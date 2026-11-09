/*
 * Citador — estilos de bibliografía.
 * Estilos incluidos (escritos para Citador), estilos propios del usuario y el estilo
 * que viaja dentro de cada documento.
 */
(function (root) {
  "use strict";

  var B = root.CitadorBib, S = root.CitadorStore;

  function builtins() { return B.builtinStyles().map(B.completeStyle); }

  function userStyles() {
    var all = S.stylesMap();
    return Object.keys(all).map(function (k) { return B.completeStyle(all[k]); })
      .sort(function (a, b) { return String(a.name).localeCompare(String(b.name), "es"); });
  }

  function find(id) {
    var list = builtins().concat(userStyles());
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function save(style) {
    var s = B.clone(style);
    delete s.builtin;
    if (!s.id || /^(vancouver|ama|apa|harvard)$/.test(s.id)) s.id = "user-" + S.newKey(6);
    return B.completeStyle(S.putStyle(s));
  }

  function remove(id) {
    S.deleteStyle(id);
  }

  function isMine(id) { return !!S.stylesMap()[id]; }

  /** Archivo para compartir un estilo. */
  function toFile(style) {
    var s = B.clone(style);
    delete s.builtin;
    return JSON.stringify({ format: "citador-style", version: 1, style: s }, null, 2);
  }

  function fromFile(text) {
    var j = JSON.parse(text);
    var s = j && j.format === "citador-style" ? j.style : j;
    if (!s || !s.templates || !s.names) throw new Error("El archivo no es un estilo de Citador.");
    return B.completeStyle(s);
  }

  root.CitadorStyles = { builtins: builtins, userStyles: userStyles, find: find, save: save, remove: remove, isMine: isMine, toFile: toFile, fromFile: fromFile };
})(window);
