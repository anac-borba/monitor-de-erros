/*
 * SDK do monitor de erros. Inclua no seu site:
 *   <script src="https://SEU-MONITOR/sdk.js"></script>
 *   <script>Monitor.init({ endpoint: "https://SEU-MONITOR/api/CHAVE/events", release: "1.0.0" })</script>
 * Captura erros não tratados, promessas rejeitadas e o que você enviar com Monitor.capture(erro).
 */
(function (global) {
  "use strict";
  var cfg = null, crumbs = [], sent = 0, lastKey = "", lastAt = 0, MAX_PER_PAGE = 30;

  function crumb(kind, text) {
    crumbs.push({ ts: Date.now(), kind: kind, text: String(text).slice(0, 200) });
    if (crumbs.length > 20) crumbs.shift();
  }

  function userId() {
    try {
      var id = localStorage.getItem("monitor_uid");
      if (!id) { id = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem("monitor_uid", id); }
      return id;
    } catch (e) { return undefined; }
  }

  function send(payload) {
    if (!cfg || sent >= MAX_PER_PAGE || Math.random() > cfg.sampleRate) return;
    var key = payload.type + payload.message + (payload.stack || "").slice(0, 300);
    if (key === lastKey && Date.now() - lastAt < 5000) return; // o mesmo erro em sequência conta uma vez
    lastKey = key; lastAt = Date.now(); sent++;
    var body = JSON.stringify(payload);
    // text/plain evita a requisição de pré-verificação (CORS) e funciona até quando a página está fechando.
    var blob = new Blob([body], { type: "text/plain" });
    if (!(navigator.sendBeacon && navigator.sendBeacon(cfg.endpoint, blob))) {
      fetch(cfg.endpoint, { method: "POST", body: body, keepalive: true, headers: { "Content-Type": "text/plain" } }).catch(function () {});
    }
  }

  function capture(err, tags) {
    var e = err instanceof Error ? err : new Error(typeof err === "string" ? err : safe(err));
    send({ type: e.name || "Error", message: String(e.message || e), stack: e.stack || "", url: location.href,
      release: cfg && cfg.release, user: cfg && cfg.user || userId(), breadcrumbs: crumbs.slice(), tags: tags || {} });
  }

  function safe(v) { try { return JSON.stringify(v); } catch (e) { return String(v); } }

  function describe(el) {
    if (!el || !el.tagName) return "";
    var s = el.tagName.toLowerCase() + (el.id ? "#" + el.id : "");
    var text = (el.innerText || el.value || el.getAttribute("aria-label") || "").trim().slice(0, 40);
    return s + (text ? " “" + text + "”" : "");
  }

  function init(options) {
    if (cfg) return;
    cfg = { endpoint: options.endpoint, release: options.release, user: options.user, sampleRate: options.sampleRate == null ? 1 : options.sampleRate };
    global.addEventListener("error", function (ev) {
      if (ev.error) capture(ev.error);
      else if (ev.message) send({ type: "Error", message: ev.message, stack: ev.filename ? "at (" + ev.filename + ":" + ev.lineno + ":" + ev.colno + ")" : "",
        url: location.href, release: cfg.release, user: cfg.user || userId(), breadcrumbs: crumbs.slice() });
    });
    global.addEventListener("unhandledrejection", function (ev) {
      var r = ev.reason;
      if (r instanceof Error) { var e = new Error(r.message); e.name = "UnhandledRejection"; e.stack = r.stack; capture(e); }
      else capture(Object.assign(new Error(typeof r === "string" ? r : safe(r)), { name: "UnhandledRejection" }));
    });
    document.addEventListener("click", function (ev) { var t = ev.target && ev.target.closest && ev.target.closest("button,a,[role=button],input"); if (t) crumb("clique", describe(t)); }, true);
    var push = history.pushState;
    history.pushState = function () { var r = push.apply(this, arguments); crumb("navegação", location.pathname); return r; };
    global.addEventListener("popstate", function () { crumb("navegação", location.pathname); });
    if (global.fetch) {
      var f = global.fetch;
      global.fetch = function (input, init) {
        var u = typeof input === "string" ? input : input && input.url;
        if (u && String(u).indexOf(cfg.endpoint) === 0) return f.apply(this, arguments);
        return f.apply(this, arguments).then(function (res) { if (res.status >= 400) crumb("rede", (init && init.method || "GET") + " " + u + " → " + res.status); return res; },
          function (err) { crumb("rede", "falhou: " + u); throw err; });
      };
    }
    var ce = console.error;
    console.error = function () { crumb("console", Array.prototype.map.call(arguments, function (a) { return a instanceof Error ? a.message : typeof a === "string" ? a : safe(a); }).join(" ")); return ce.apply(console, arguments); };
    crumb("navegação", location.pathname);
  }

  global.Monitor = { init: init, capture: capture, breadcrumb: crumb, setUser: function (id) { if (cfg) cfg.user = id; } };
})(typeof window !== "undefined" ? window : globalThis);
