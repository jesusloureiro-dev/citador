/*
 * Citador — cuenta y sincronización de la biblioteca personal.
 * Usa Supabase (autenticación por código enviado al email + una tabla con la
 * biblioteca de cada usuario) mediante llamadas HTTP, sin librerías externas.
 * La configuración está en js/config.js.
 */
(function (root) {
  "use strict";

  var S = root.CitadorStore, M = root.CitadorMerge;
  var AUTH_KEY = "citador.auth.v1";
  var META_KEY = "citador.sync.v1";

  function conf() { return root.CITADOR_CONFIG || {}; }
  function configured() { var c = conf(); return !!(c.supabaseUrl && c.supabaseAnonKey); }
  function base() { return String(conf().supabaseUrl || "").replace(/\/+$/, ""); }

  function lsGet(k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* nada */ } }

  var session = lsGet(AUTH_KEY);
  var meta = lsGet(META_KEY) || {};
  var state = { status: "idle", message: "", lastSync: meta.lastSync || 0 };
  var uiListeners = [];
  function setState(patch) {
    for (var k in patch) state[k] = patch[k];
    uiListeners.forEach(function (fn) { try { fn(state); } catch (e) { console.error(e); } });
  }

  // ---------------------------------------------------------------------------
  // HTTP
  // ---------------------------------------------------------------------------
  function request(method, path, body, opts) {
    opts = opts || {};
    var headers = { apikey: conf().supabaseAnonKey, "Content-Type": "application/json" };
    if (opts.auth && session) headers.Authorization = "Bearer " + session.access_token;
    if (opts.prefer) headers.Prefer = opts.prefer;
    return fetch(base() + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) {
        return r.text().then(function (t) {
          var j = null;
          try { j = t ? JSON.parse(t) : null; } catch (e) { j = t; }
          if (!r.ok) {
            var msg = (j && (j.msg || j.message || j.error_description || j.error)) || ("HTTP " + r.status);
            var err = new Error(msg); err.status = r.status; err.body = j;
            throw err;
          }
          return j;
        });
      });
  }

  // ---------------------------------------------------------------------------
  // Cuenta
  // ---------------------------------------------------------------------------
  function sendCode(email) {
    return request("POST", "/auth/v1/otp", { email: email, create_user: true });
  }

  function saveSession(j) {
    session = {
      access_token: j.access_token, refresh_token: j.refresh_token,
      expires_at: Date.now() + (j.expires_in || 3600) * 1000,
      user: { id: j.user && j.user.id, email: j.user && j.user.email }
    };
    lsSet(AUTH_KEY, session);
  }

  function verifyCode(email, code) {
    return request("POST", "/auth/v1/verify", { type: "email", email: email, token: String(code).replace(/\s+/g, "") })
      .then(function (j) {
        saveSession(j);
        setState({ status: "idle", message: "" });
        return syncNow();
      });
  }

  function refreshIfNeeded() {
    if (!session) return Promise.reject(new Error("Sin sesión"));
    if (session.expires_at - Date.now() > 60000) return Promise.resolve();
    return request("POST", "/auth/v1/token?grant_type=refresh_token", { refresh_token: session.refresh_token })
      .then(saveSession)
      .catch(function (e) {
        if (e.status === 400 || e.status === 401) { signOut(true); throw new Error("La sesión ha caducado. Vuelve a entrar."); }
        throw e;
      });
  }

  function signOut(silent) {
    var tok = session && session.access_token;
    session = null;
    lsSet(AUTH_KEY, null);
    meta = {}; lsSet(META_KEY, null);
    if (tok && !silent) fetch(base() + "/auth/v1/logout", { method: "POST", headers: { apikey: conf().supabaseAnonKey, Authorization: "Bearer " + tok } }).catch(function () {});
    setState({ status: "idle", message: "", lastSync: 0 });
  }

  function user() { return session ? session.user : null; }

  // ---------------------------------------------------------------------------
  // Sincronización
  // ---------------------------------------------------------------------------
  function pull() {
    return request("GET", "/rest/v1/libraries?select=data,rev&user_id=eq." + encodeURIComponent(session.user.id), null, { auth: true })
      .then(function (rows) { return rows && rows[0] ? rows[0] : null; });
  }

  function push(data, prevRev) {
    if (prevRev == null) {
      return request("POST", "/rest/v1/libraries", { user_id: session.user.id, data: data, rev: 1 }, { auth: true, prefer: "return=representation" })
        .then(function (rows) { return rows && rows[0] ? rows[0].rev : 1; });
    }
    // escritura condicionada: solo si nadie ha escrito desde que leímos
    return request("PATCH", "/rest/v1/libraries?user_id=eq." + encodeURIComponent(session.user.id) + "&rev=eq." + prevRev,
      { data: data, rev: prevRev + 1, updated_at: new Date().toISOString() }, { auth: true, prefer: "return=representation" })
      .then(function (rows) {
        if (!rows || !rows.length) { var e = new Error("conflict"); e.conflict = true; throw e; }
        return rows[0].rev;
      });
  }

  var running = null, again = false;

  function syncNow() {
    if (!configured() || !session) return Promise.resolve(false);
    if (running) { again = true; return running; }
    setState({ status: "syncing", message: "" });
    running = cycle(0).then(function (changed) {
      meta.lastSync = Date.now(); lsSet(META_KEY, meta);
      setState({ status: "ok", message: "", lastSync: meta.lastSync });
      return changed;
    }).catch(function (e) {
      console.error("Citador: sincronización", e);
      var msg = /Failed to fetch|NetworkError|Load failed/.test(String(e.message)) ? "Sin conexión. Se sincronizará más tarde." : e.message;
      setState({ status: "error", message: msg });
      return false;
    }).then(function (r) {
      running = null;
      if (again) { again = false; return syncNow(); }
      return r;
    });
    return running;
  }

  function cycle(attempt) {
    return refreshIfNeeded().then(pull).then(function (row) {
      var local = S.snapshot();
      var remote = row ? row.data : null;
      var merged = M.merge(local, remote);
      var fpMerged = M.fingerprint(merged);
      var localChanged = fpMerged !== M.fingerprint(local);
      if (localChanged) S.replaceLibrary(merged);
      var remoteChanged = !row || fpMerged !== M.fingerprint(remote);
      if (!remoteChanged) return localChanged;
      return push(merged, row ? row.rev : null).then(function () { return localChanged; });
    }).catch(function (e) {
      if (e.conflict && attempt < 3) return cycle(attempt + 1);
      if (e.status === 409 && attempt < 3) return cycle(attempt + 1);
      throw e;
    });
  }

  // cambios locales: se suben poco después; y se consulta el servidor de vez en cuando
  var pushTimer = null;
  S.onChange(function (origin) {
    if (origin !== "local" || !session || !configured()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(syncNow, 2500);
  });

  var started = false;
  function start() {
    if (started) return;
    started = true;
    if (session && configured()) syncNow();
    setInterval(function () {
      if (session && configured() && (typeof document === "undefined" || !document.hidden)) syncNow();
    }, 90000);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", function () { if (!document.hidden && session) syncNow(); });
    }
  }

  // ---------------------------------------------------------------------------
  // Interfaz (la usan el complemento y la aplicación web)
  // ---------------------------------------------------------------------------
  function esc(s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }

  function when(ts) {
    if (!ts) return "";
    var d = Date.now() - ts;
    if (d < 60000) return "hace un momento";
    if (d < 3600000) return "hace " + Math.round(d / 60000) + " min";
    return new Date(ts).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }

  /** Dibuja el bloque de cuenta en `el`. */
  function mount(el) {
    var step = "email", email = "", busy = false, err = "";

    function draw() {
      if (!configured()) {
        el.innerHTML = "<p class='hint'>La sincronización entre equipos aún no está activada. Mientras tanto, tu biblioteca se guarda solo aquí; puedes pasarla a otro equipo exportándola como archivo .citador.</p>";
        return;
      }
      var u = user();
      if (u) {
        var st = state.status === "syncing" ? "Sincronizando…"
          : state.status === "error" ? "<span class='error'>" + esc(state.message) + "</span>"
          : state.lastSync ? "Sincronizada " + when(state.lastSync) : "";
        el.innerHTML = "<div class='acct'><div><strong>" + esc(u.email) + "</strong><div class='muted small'>" + st + "</div></div>" +
          "<div class='acct-actions'><button class='linkbtn' data-a='sync'>Sincronizar ahora</button><button class='linkbtn' data-a='out'>Salir</button></div></div>";
        return;
      }
      if (step === "email") {
        el.innerHTML = "<p class='hint'>Entra con tu email para tener la misma biblioteca, bibliotecas con nombre y estilos en todos tus equipos.</p>" +
          "<div class='row'><input type='email' class='field acct-in' data-f='email' placeholder='tu@email.com' value='" + esc(email) + "' autocomplete='email'>" +
          "<button class='primary' data-a='send'" + (busy ? " disabled" : "") + ">" + (busy ? "Enviando…" : "Enviar código") + "</button></div>" +
          (err ? "<p class='error small'>" + esc(err) + "</p>" : "");
      } else {
        el.innerHTML = "<p class='hint'>Te hemos enviado un código a <strong>" + esc(email) + "</strong>. Escríbelo aquí (mira también en spam).</p>" +
          "<div class='row'><input class='field acct-in code' data-f='code' inputmode='numeric' autocomplete='one-time-code' placeholder='123456'>" +
          "<button class='primary' data-a='verify'" + (busy ? " disabled" : "") + ">" + (busy ? "Comprobando…" : "Entrar") + "</button></div>" +
          "<button class='linkbtn small' data-a='back'>Usar otro email</button>" +
          (err ? "<p class='error small'>" + esc(err) + "</p>" : "");
      }
    }

    function friendly(e) {
      var m = String(e && e.message || e);
      if (/rate limit|too many|seconds/i.test(m)) return "Has pedido demasiados códigos seguidos. Espera un minuto y vuelve a intentarlo.";
      if (/expired|invalid|otp/i.test(m)) return "El código no es válido o ha caducado. Pide uno nuevo.";
      if (/Failed to fetch|NetworkError|Load failed/.test(m)) return "Sin conexión con el servidor.";
      return m;
    }

    el.addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-a]"); if (!b) return;
      var a = b.getAttribute("data-a");
      if (a === "send") {
        var inp = el.querySelector("[data-f=email]");
        email = (inp.value || "").trim();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err = "Escribe un email válido."; draw(); return; }
        busy = true; err = ""; draw();
        sendCode(email).then(function () { step = "code"; }).catch(function (e) { err = friendly(e); })
          .then(function () { busy = false; draw(); var c = el.querySelector("[data-f=code]"); if (c) c.focus(); });
      }
      if (a === "verify") {
        var code = (el.querySelector("[data-f=code]").value || "").trim();
        if (!code) return;
        busy = true; err = ""; draw();
        verifyCode(email, code).then(function () { step = "email"; }).catch(function (e) { err = friendly(e); })
          .then(function () { busy = false; draw(); });
      }
      if (a === "back") { step = "email"; err = ""; draw(); }
      if (a === "sync") syncNow();
      if (a === "out") signOut();
    });
    el.addEventListener("keydown", function (ev) {
      if (ev.key !== "Enter" || !ev.target.matches(".acct-in")) return;
      ev.preventDefault();
      var btn = el.querySelector(step === "email" ? "[data-a=send]" : "[data-a=verify]");
      if (btn) btn.click();
    });
    uiListeners.push(draw);
    draw();
  }

  root.CitadorSync = {
    configured: configured, user: user, sendCode: sendCode, verifyCode: verifyCode, signOut: signOut,
    syncNow: syncNow, start: start, mount: mount, state: function () { return state; },
    onState: function (fn) { uiListeners.push(fn); }
  };
})(window);
