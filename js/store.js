/*
 * Citador — almacenamiento.
 *  - Biblioteca personal y bibliotecas con nombre: almacenamiento local del complemento.
 *  - Datos del documento (referencias del artículo, citas, estilo): una parte XML
 *    propia dentro del .docx («Custom XML Part»). La puede leer cualquier versión de
 *    Citador, sea cual sea su identificador, y viaja con el archivo.
 */
(function (root) {
  "use strict";

  var LIB_KEY = "citador.library.v1";
  var PREF_KEY = "citador.prefs.v1";
  var NS = "urn:citador:document:v1";
  var DOC_FORMAT = "citador-docx", DOC_VERSION = 3;
  function X() { return root.CitadorSrbId; }

  function safeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  function newKey(n) {
    var s = "", chars = "abcdefghijkmnpqrstuvwxyz23456789";
    var arr = new Uint32Array(n || 6);
    (root.crypto || window.crypto).getRandomValues(arr);
    for (var i = 0; i < arr.length; i++) s += chars[arr[i] % chars.length];
    return s;
  }

  // ---------------------------------------------------------------------------
  // Preferencias (solo de este equipo)
  // ---------------------------------------------------------------------------
  var prefs = {};
  (function () { var raw = safeGet(PREF_KEY); if (raw) { try { prefs = JSON.parse(raw) || {}; } catch (e) { prefs = {}; } } })();
  function getPref(k, d) { return prefs[k] === undefined ? d : JSON.parse(JSON.stringify(prefs[k])); }
  function setPref(k, v) { prefs[k] = v; safeSet(PREF_KEY, JSON.stringify(prefs)); }

  // ---------------------------------------------------------------------------
  // Biblioteca personal (sincronizable): referencias, bibliotecas con nombre y estilos
  // ---------------------------------------------------------------------------
  var lib;
  function blank() { return { items: {}, collections: {}, styles: {}, deleted: { items: {}, collections: {}, styles: {} } }; }

  (function load() {
    lib = blank();
    var raw = safeGet(LIB_KEY);
    if (raw) { try { var l = JSON.parse(raw); if (l) lib = root.CitadorMerge.normalize(l); } catch (e) { /* vacía */ } }
    var changed = false;
    // versiones anteriores: bibliotecas con nombre y estilos en las preferencias
    var oldCols = prefs.collections;
    if (Array.isArray(oldCols)) {
      oldCols.forEach(function (c) { if (!lib.collections[c.id]) lib.collections[c.id] = { id: c.id, name: c.name, keys: c.keys || [], updated: Date.now() }; });
      delete prefs.collections; changed = true;
    }
    var oldStyles = prefs.userStyles;
    if (oldStyles && typeof oldStyles === "object") {
      Object.keys(oldStyles).forEach(function (id) { if (!lib.styles[id]) lib.styles[id] = oldStyles[id]; });
      delete prefs.userStyles; changed = true;
    }
    Object.keys(lib.items).forEach(function (k) {
      var it = lib.items[k];
      if (!it._updated) it._updated = it._added || 1;
      if (X().ensure(it)) changed = true;          // biblioteca antigua: se calcula el srb-id
    });
    if (changed) { safeSet(PREF_KEY, JSON.stringify(prefs)); safeSet(LIB_KEY, JSON.stringify(lib)); }
  })();

  var listeners = [];
  /** fn(origen): «local» cuando cambia en este equipo, «remote» cuando llega de la sincronización. */
  function onChange(fn) { listeners.push(fn); }
  function emit(origin) { listeners.forEach(function (fn) { try { fn(origin); } catch (e) { console.error(e); } }); }

  var saveTimer = null, lastSaveOk = true;
  function saveLib() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { lastSaveOk = safeSet(LIB_KEY, JSON.stringify(lib)); }, 150);
    emit("local");
  }
  function flush() { clearTimeout(saveTimer); lastSaveOk = safeSet(LIB_KEY, JSON.stringify(lib)); }

  function now() {
    // marcas estrictamente crecientes en este equipo
    var t = Date.now();
    if (t <= now.last) t = now.last + 1;
    now.last = t;
    return t;
  }
  now.last = 0;

  function index(items) {
    var idx = {};
    Object.keys(items).forEach(function (k) {
      root.CitadorImport.identityKeys(items[k]).forEach(function (ik) { idx[ik] = k; });
    });
    return idx;
  }

  /** Añade referencias evitando duplicados. Devuelve {keys, added, existing}. */
  function addItems(items, extraPool) {
    var pool = {};
    Object.keys(lib.items).forEach(function (k) { pool[k] = lib.items[k]; });
    if (extraPool) Object.keys(extraPool).forEach(function (k) { if (!pool[k]) pool[k] = extraPool[k]; });
    var idx = index(pool);
    var keys = [], added = 0, existing = 0;
    items.forEach(function (it) {
      var found = null;
      root.CitadorImport.identityKeys(it).some(function (ik) { if (idx[ik]) { found = idx[ik]; return true; } return false; });
      if (found) {
        existing++;
        // si llega con el ID del Screener o del Repositorio y la nuestra lo tenía calculado, se adopta el suyo
        var imp = X().importedId(it);
        var have = lib.items[found];
        if (imp && have && !(have.srb && have.srb.idOrigin === "import")) {
          have.srb = Object.assign({}, have.srb || {}, { id: imp, idOrigin: "import" });
          have._updated = now();
        }
        if (!lib.items[found] && pool[found]) { lib.items[found] = JSON.parse(JSON.stringify(pool[found])); lib.items[found]._updated = now(); delete lib.deleted.items[found]; }
        if (keys.indexOf(found) < 0) keys.push(found);
        return;
      }
      var k = it.id && !pool[it.id] && /^[a-z0-9]{4,12}$/.test(it.id) ? it.id : newKey(6);
      while (pool[k]) k = newKey(6);
      var copy = JSON.parse(JSON.stringify(it));
      copy.id = k;
      X().ensure(copy);
      copy._added = copy._updated = now();
      lib.items[k] = copy;
      delete lib.deleted.items[k];
      pool[k] = copy;
      root.CitadorImport.identityKeys(copy).forEach(function (ik) { idx[ik] = k; });
      keys.push(k);
      added++;
    });
    saveLib();
    return { keys: keys, added: added, existing: existing };
  }

  function putItem(key, item) {
    var copy = JSON.parse(JSON.stringify(item));
    copy.id = key;
    copy._added = (lib.items[key] && lib.items[key]._added) || copy._added || now();
    copy._updated = now();
    X().ensure(copy);
    lib.items[key] = copy;
    delete lib.deleted.items[key];
    saveLib();
    return copy;
  }

  function deleteItem(key) {
    delete lib.items[key];
    var t = now();
    lib.deleted.items[key] = t;
    Object.keys(lib.collections).forEach(function (id) {
      var c = lib.collections[id];
      if (c.keys.indexOf(key) >= 0) { c.keys = c.keys.filter(function (k) { return k !== key; }); c.updated = t; }
    });
    saveLib();
  }
  function getItem(key) { return lib.items[key] || null; }
  function allItems() { return lib.items; }

  /** Incorpora a la biblioteca las referencias de un documento abierto (p. ej. de un coautor). */
  function mergeFromDocument(docItems) {
    var n = 0;
    Object.keys(docItems || {}).forEach(function (k) {
      if (!lib.items[k] && !lib.deleted.items[k]) {
        var c = JSON.parse(JSON.stringify(docItems[k]));
        X().ensure(c);
        c._added = c._updated = now();
        lib.items[k] = c; n++;
      }
    });
    if (n) saveLib();
    return n;
  }

  // ---------------------------------------------------------------------------
  // Bibliotecas con nombre
  // ---------------------------------------------------------------------------
  function collections() {
    return Object.keys(lib.collections).map(function (id) { return JSON.parse(JSON.stringify(lib.collections[id])); })
      .sort(function (a, b) { return a.name.localeCompare(b.name, "es"); });
  }
  function touchCol(id, fn) {
    var c = lib.collections[id];
    if (!c) return;
    fn(c); c.updated = now(); saveLib();
  }
  function createCollection(name, keys, extra) {
    var c = Object.assign({ id: newKey(8), name: name, keys: (keys || []).slice(), updated: now() }, extra || {});
    lib.collections[c.id] = c;
    saveLib();
    return JSON.parse(JSON.stringify(c));
  }
  function addToCollection(id, keys) {
    touchCol(id, function (c) { keys.forEach(function (k) { if (c.keys.indexOf(k) < 0) c.keys.push(k); }); });
  }
  function removeFromCollection(id, keys) {
    touchCol(id, function (c) { c.keys = c.keys.filter(function (k) { return keys.indexOf(k) < 0; }); });
  }
  function renameCollection(id, name) { touchCol(id, function (c) { c.name = name; }); }
  function deleteCollection(id) { delete lib.collections[id]; lib.deleted.collections[id] = now(); saveLib(); }

  // ---------------------------------------------------------------------------
  // Estilos propios
  // ---------------------------------------------------------------------------
  function stylesMap() { return JSON.parse(JSON.stringify(lib.styles)); }
  function putStyle(s) {
    var c = JSON.parse(JSON.stringify(s));
    c.updated = now();
    lib.styles[c.id] = c;
    delete lib.deleted.styles[c.id];
    saveLib();
    return c;
  }
  function deleteStyle(id) { delete lib.styles[id]; lib.deleted.styles[id] = now(); saveLib(); }

  // ---------------------------------------------------------------------------
  // Sincronización
  // ---------------------------------------------------------------------------
  function snapshot() { return JSON.parse(JSON.stringify(lib)); }

  /** Sustituye la biblioteca por la versión fusionada que llega del servidor. */
  function replaceLibrary(merged) {
    lib = root.CitadorMerge.normalize(JSON.parse(JSON.stringify(merged)));
    flush();
    emit("remote");
  }

  // ---------------------------------------------------------------------------
  // Datos del documento: Custom XML Part
  // ---------------------------------------------------------------------------
  var memoryDoc = null;

  function hasXmlParts() {
    return !!(root.Office && Office.context && Office.context.document && Office.context.document.customXmlParts);
  }

  function xmlEsc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

  /**
   * Formato de los datos del Citador dentro del .docx (documentado en citador_formato_docx.md).
   * Versión 3: referencias con srb-id, citas con sus srb-id en orden de aparición y
   * bibliografía con su numeración.
   */
  function toXml(doc) {
    var data = {
      format: DOC_FORMAT, version: DOC_VERSION, idAlgorithm: "srb-id/1",
      generator: "Citador", updated: new Date().toISOString(),
      linked: doc.linked !== false,
      items: doc.items, cites: doc.cites, bibliography: doc.bibliography || [],
      config: doc.config, library: doc.library || null
    };
    if (doc.conversion) data.conversion = doc.conversion;
    if (doc.docOnly && Object.keys(doc.docOnly).length) data.docOnly = doc.docOnly;
    if (doc.qcCheck) data.qcCheck = doc.qcCheck;
    return '<citador xmlns="' + NS + '" version="' + DOC_VERSION + '"><data>' + xmlEsc(JSON.stringify(data)) + "</data></citador>";
  }

  function fromXml(xml) {
    var d = new DOMParser().parseFromString(xml, "application/xml");
    var el = d.getElementsByTagNameNS(NS, "data")[0] || d.getElementsByTagName("data")[0];
    return el ? JSON.parse(el.textContent) : null;
  }

  /** Documentos de versiones anteriores: se calcula el srb-id de cada referencia que no lo tenga. */
  function migrateDoc(d) {
    var changed = false;
    Object.keys(d.items || {}).forEach(function (k) { if (X().ensure(d.items[k])) changed = true; });
    if (!d.version || d.version < DOC_VERSION) changed = true;
    return changed;
  }

  function call(fn) {
    return new Promise(function (resolve, reject) {
      fn(function (res) {
        if (res.status === Office.AsyncResultStatus.Failed) reject(res.error); else resolve(res.value);
      });
    });
  }

  function legacySettings() {
    try {
      var s = Office.context.document.settings;
      var items = s.get("citador.items"), cites = s.get("citador.cites"), config = s.get("citador.config");
      if (items || cites) return { items: items || {}, cites: cites || {}, config: config || null };
    } catch (e) { /* sin datos antiguos */ }
    return null;
  }

  /** Lee los datos del documento (Promise). */
  function readDoc() {
    var empty = { items: {}, cites: {}, config: null, library: null, bibliography: [], linked: true };
    if (!hasXmlParts()) {
      if (!memoryDoc) return Promise.resolve(empty);
      var m = JSON.parse(JSON.stringify(memoryDoc));
      m.migrated = migrateDoc(m);
      return Promise.resolve(m);
    }
    var parts = Office.context.document.customXmlParts;
    return call(function (cb) { parts.getByNamespaceAsync(NS, cb); }).then(function (list) {
      if (!list || !list.length) {
        var legacy = legacySettings();
        if (!legacy) return empty;
        var l = Object.assign(empty, legacy, { migrated: true });
        migrateDoc(l);
        return l;
      }
      return call(function (cb) { list[list.length - 1].getXmlAsync(cb); }).then(function (xml) {
        var d = fromXml(xml) || {};
        var out = { items: d.items || {}, cites: d.cites || {}, config: d.config || null, library: d.library || null,
          bibliography: d.bibliography || [], linked: d.linked !== false, version: d.version || 2, conversion: d.conversion || null, docOnly: d.docOnly || {}, qcCheck: d.qcCheck || null };
        out.migrated = migrateDoc(out);
        return out;
      });
    }).catch(function () { return legacySettings() || empty; });
  }

  var writeChain = Promise.resolve(), writeTimer = null, pendingDoc = null;

  function writeNow(doc) {
    if (!hasXmlParts()) { memoryDoc = JSON.parse(JSON.stringify(doc)); return Promise.resolve(); }
    var parts = Office.context.document.customXmlParts;
    var xml = toXml(doc);
    return call(function (cb) { parts.getByNamespaceAsync(NS, cb); }).then(function (list) {
      return (list || []).reduce(function (p, part) {
        return p.then(function () { return call(function (cb) { part.deleteAsync(cb); }); });
      }, Promise.resolve());
    }).then(function () {
      return call(function (cb) { parts.addAsync(xml, cb); });
    });
  }

  /** Guarda los datos del documento (agrupa cambios seguidos). */
  function writeDoc(doc) {
    pendingDoc = doc;
    clearTimeout(writeTimer);
    writeTimer = setTimeout(function () {
      var d = JSON.parse(JSON.stringify(pendingDoc));
      writeChain = writeChain.then(function () { return writeNow(d); }).catch(function (e) { console.error("Citador: no se pudo guardar en el documento", e); });
    }, 400);
  }

  root.CitadorStore = {
    NS: NS,
    newKey: newKey,
    addItems: addItems, putItem: putItem, deleteItem: deleteItem, getItem: getItem, allItems: allItems,
    mergeFromDocument: mergeFromDocument,
    getPref: getPref, setPref: setPref,
    stylesMap: stylesMap, putStyle: putStyle, deleteStyle: deleteStyle,
    snapshot: snapshot, replaceLibrary: replaceLibrary, onChange: onChange, flush: flush,
    collections: collections, createCollection: createCollection, addToCollection: addToCollection,
    removeFromCollection: removeFromCollection, renameCollection: renameCollection, deleteCollection: deleteCollection,
    readDoc: readDoc, writeDoc: writeDoc, toXml: toXml, fromXml: fromXml, migrateDoc: migrateDoc,
    DOC_FORMAT: DOC_FORMAT, DOC_VERSION: DOC_VERSION,
    lastSaveOk: function () { return lastSaveOk; }
  };
})(window);
