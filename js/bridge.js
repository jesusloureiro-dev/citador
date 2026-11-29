/*
 * Citador — puente entre el panel y el Buscador de referencias abierto en una ventana grande.
 *
 * En Word: ventana de diálogo de Office (Office.context.ui.displayDialogAsync). El Buscador habla con el
 * panel con messageParent; el panel le contesta con messageChild (DialogApi 1.2). Si esta versión de
 * Office no tiene messageChild, la lista va en la dirección de la ventana cuando cabe; si no cabe, el
 * Buscador pide pegarla (el resto del recorrido funciona igual).
 * En el navegador (modo de prueba y aplicación web): window.open + postMessage, con el mismo protocolo.
 *
 * Protocolo (JSON, troceado para no pasar del límite de tamaño de los mensajes de Office):
 *   Buscador → panel  {t:"ready"}                         ya está cargado y espera la lista
 *   panel → Buscador  {t:"refs", name, refs:[{n, text}]}  lista de referencias del manuscrito
 *   Buscador → panel  {t:"result", name, items, personal} referencias validadas (CSL-JSON con srb)
 *   Buscador → panel  {t:"cancel"}                        cerrado sin enviar
 *
 * Del manuscrito solo sale la lista de referencias; el texto no se envía a ninguna parte.
 */
(function (root) {
  "use strict";

  var CHUNK = 24000;            // caracteres por mensaje
  var URL_MAX = 1500;           // lista en la dirección de la ventana, solo si es corta

  function chunks(obj) {
    var s = JSON.stringify(obj), id = Math.random().toString(36).slice(2, 9), out = [];
    var n = Math.max(1, Math.ceil(s.length / CHUNK));
    for (var i = 0; i < n; i++) out.push(JSON.stringify({ t: "chunk", id: id, i: i, n: n, d: s.slice(i * CHUNK, (i + 1) * CHUNK) }));
    return out;
  }

  /** Reúne los trozos de cada mensaje y llama a onMessage con el objeto completo. */
  function assembler(onMessage) {
    var parts = {};
    return function (raw) {
      var m;
      try { m = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (e) { return; }
      if (!m || m.t !== "chunk") { if (m && m.t) onMessage(m); return; }
      var p = parts[m.id] = parts[m.id] || { n: m.n, got: 0, d: [] };
      if (p.d[m.i] == null) { p.d[m.i] = m.d; p.got++; }
      if (p.got === p.n) { delete parts[m.id]; try { onMessage(JSON.parse(p.d.join(""))); } catch (e) { console.error("Citador: mensaje incompleto", e); } }
    };
  }

  function inOffice() {
    try { return !!(root.Office && Office.context && Office.context.ui && Office.context.ui.displayDialogAsync); } catch (e) { return false; }
  }
  function canMessageChild() {
    try { return !!(Office.context.requirements && Office.context.requirements.isSetSupported("DialogApi", "1.2")); } catch (e) { return false; }
  }
  function b64url(s) {
    var b = btoa(unescape(encodeURIComponent(s)));
    return b.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function unb64url(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    return decodeURIComponent(escape(atob(s)));
  }

  // ---------------------------------------------------------------------------
  // Lado del panel
  // ---------------------------------------------------------------------------
  /**
   * Abre el Buscador con la lista del manuscrito.
   * payload: {name, refs:[{n, text}]}
   * handlers: {onResult({name, items, personal}), onCancel(), onError(mensaje)}
   * Devuelve {close()}.
   */
  function openBuscador(payload, handlers) {
    var base = location.href.replace(/[?#].*$/, "").replace(/[^\/]*$/, "");
    var url = base + "buscador.html?citador=1";
    var finished = false;
    function done(kind, data) {
      if (finished) return;
      finished = true;
      if (kind === "result" && handlers.onResult) handlers.onResult(data);
      if (kind === "cancel" && handlers.onCancel) handlers.onCancel();
    }

    if (inOffice()) {
      var dialog = null;
      var child = canMessageChild();
      if (!child) {
        var enc = b64url(JSON.stringify(payload));
        if (enc.length <= URL_MAX) url += "#refs=" + enc;
        else url += "#paste=1";
      }
      var onMsg = assembler(function (m) {
        if (m.t === "ready") {
          if (child) chunks({ t: "refs", name: payload.name, refs: payload.refs }).forEach(function (c) { dialog.messageChild(c); });
        } else if (m.t === "result") { done("result", m); try { dialog.close(); } catch (e) {} }
        else if (m.t === "cancel") { done("cancel"); try { dialog.close(); } catch (e) {} }
      });
      Office.context.ui.displayDialogAsync(url, { height: 90, width: 90, displayInIframe: false, promptBeforeOpen: false }, function (res) {
        if (res.status !== "succeeded") {
          var msg = res.error && res.error.code === 12007 ? "Ya hay una ventana del Buscador abierta." :
            res.error && res.error.code === 12009 ? "Word ha bloqueado la ventana. Vuelve a pulsar el botón." :
            "No se pudo abrir el Buscador" + (res.error ? " (" + res.error.message + ")" : "") + ".";
          if (handlers.onError) handlers.onError(msg);
          return;
        }
        dialog = res.value;
        dialog.addEventHandler(Office.EventType.DialogMessageReceived, function (arg) { onMsg(arg.message); });
        dialog.addEventHandler(Office.EventType.DialogEventReceived, function (arg) {
          // 12006: la persona cerró la ventana
          done("cancel");
        });
      });
      return { close: function () { try { dialog && dialog.close(); } catch (e) {} } };
    }

    // Navegador: ventana nueva y postMessage
    var w = root.open(url, "citador-buscador", "width=1280,height=900");
    if (!w) { if (handlers.onError) handlers.onError("El navegador ha bloqueado la ventana del Buscador. Permite las ventanas emergentes de este sitio."); return { close: function () {} }; }
    var onWinMsg = assembler(function (m) {
      if (m.t === "ready") chunks({ t: "refs", name: payload.name, refs: payload.refs }).forEach(function (c) { w.postMessage(c, location.origin); });
      else if (m.t === "result") { done("result", m); cleanup(); try { w.close(); } catch (e) {} }
      else if (m.t === "cancel") { done("cancel"); cleanup(); try { w.close(); } catch (e) {} }
    });
    function listener(ev) { if (ev.source === w && ev.origin === location.origin) onWinMsg(ev.data); }
    root.addEventListener("message", listener);
    var poll = setInterval(function () { if (w.closed) { cleanup(); done("cancel"); } }, 800);
    function cleanup() { clearInterval(poll); root.removeEventListener("message", listener); }
    return { close: function () { cleanup(); try { w.close(); } catch (e) {} } };
  }

  // ---------------------------------------------------------------------------
  // Lado del Buscador
  // ---------------------------------------------------------------------------
  var parentMode = null;   // "office" | "window" | null (Buscador abierto suelto)

  /**
   * Llamar al cargar el Buscador. Si se abrió desde el Citador, avisa de que está listo y llama a
   * onRefs({name, refs}) con la lista del manuscrito (o onPaste() si hay que pegarla).
   * Devuelve una promesa con true si está conectado al Citador.
   */
  function childInit(opts) {
    var q = location.search || "";
    if (!/[?&]citador=1\b/.test(q)) return Promise.resolve(false);
    var hash = location.hash || "";
    var onMsg = assembler(function (m) { if (m.t === "refs" && opts.onRefs) opts.onRefs({ name: m.name, refs: m.refs || [] }); });
    function fromHash() {
      var mm = /#refs=([A-Za-z0-9_-]+)/.exec(hash);
      if (mm) { try { var p = JSON.parse(unb64url(mm[1])); if (opts.onRefs) opts.onRefs(p); return true; } catch (e) {} }
      if (/#paste=1/.test(hash) && opts.onPaste) { opts.onPaste(); return true; }
      return false;
    }
    if (root.opener && root.opener !== root) {
      parentMode = "window";
      root.addEventListener("message", function (ev) { if (ev.origin === location.origin) onMsg(ev.data); });
      root.opener.postMessage(JSON.stringify({ t: "ready" }), location.origin);
      return Promise.resolve(true);
    }
    if (!root.Office || !Office.onReady) return Promise.resolve(false);
    return Office.onReady().then(function () {
      if (!Office.context || !Office.context.ui || !Office.context.ui.messageParent) return false;
      parentMode = "office";
      if (!fromHash()) {
        try {
          Office.context.ui.addHandlerAsync(Office.EventType.DialogParentMessageReceived, function (arg) { onMsg(arg.message); });
        } catch (e) { if (opts.onPaste) opts.onPaste(); }
      }
      Office.context.ui.messageParent(JSON.stringify({ t: "ready" }));
      return true;
    });
  }

  function send(obj) {
    var parts = chunks(obj);
    if (parentMode === "office") parts.forEach(function (c) { Office.context.ui.messageParent(c); });
    else if (parentMode === "window" && root.opener) parts.forEach(function (c) { root.opener.postMessage(c, location.origin); });
  }

  /** Envía al Citador las referencias validadas: {name, items, personal}. */
  function sendResult(r) { send({ t: "result", name: r.name, items: r.items, personal: !!r.personal }); }
  function cancel() { send({ t: "cancel" }); }
  function connected() { return !!parentMode; }

  var api = { openBuscador: openBuscador, childInit: childInit, sendResult: sendResult, cancel: cancel, connected: connected,
    _chunks: chunks, _assembler: assembler, _b64url: b64url, _unb64url: unb64url };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CitadorBridge = api;
})(typeof window !== "undefined" ? window : this);
