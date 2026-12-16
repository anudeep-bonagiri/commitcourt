// API client for the court. Everything on screen comes back from these calls.
// The page never invents data: mock.js is loaded only with ?mock=1, and an
// unreachable API is reported as unreachable.
//
//   ?mock=1                      use mock.js, labelled MOCK on screen
//   ?api=http://localhost:8100   call a backend on another local port
(function () {
  "use strict";

  const Court = (window.Court = window.Court || {});
  const params = new URLSearchParams(window.location.search);
  const isMock = params.get("mock") === "1";

  class ApiError extends Error {
    constructor(message, unreachable) {
      super(message);
      this.name = "ApiError";
      this.unreachable = Boolean(unreachable);
    }
  }

  // Only a local backend may be named in the URL, so a shared link cannot point
  // the page at somebody else's server. The CSP allows the same two hosts.
  function resolveBase() {
    const raw = params.get("api");
    if (!raw) return "";
    try {
      const url = new URL(raw);
      const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
      if (local && url.protocol === "http:") return url.origin;
    } catch (err) {
      // Not a URL: use this origin.
    }
    return "";
  }
  const base = resolveBase();

  Court.OFF = "The court is switched off. Its cases are stored on disk.";
  // Counted from the state the court sent: what is in its memory, not what is on its way in.
  Court.backText = (s) => {
    const n = s.cases.filter((c) => c.status !== "entering" && c.status !== "failed").length;
    return `The court is back. ${n} ${n === 1 ? "case" : "cases"} on record.`;
  };
  Court.sentence = (t) => {
    const s = String(t).trim();
    return s.charAt(0).toUpperCase() + s.slice(1) + (/[.!?]$/.test(s) ? "" : ".");
  };
  const PLAIN = {
    402: "The court has used up its budget for now.",
    429: "Too many requests. Wait a moment and try again.",
    503: "The court is not ready yet. Try again in a moment.",
  };
  const PROXY_OFFLINE = "The court is offline."; // the words of deploy/vercel/api
  // FastAPI sends a string for its own errors and a list for validation errors.
  function detailOf(body, status) {
    const d = body && body.detail;
    let text = "";
    if (typeof d === "string") text = d;
    else if (Array.isArray(d)) text = d.map((e) => (e && e.msg) || "Invalid input").join(". ");
    else if (d && typeof d === "object") text = d.message || d.msg || "";
    text = String(text).trim();
    if (!text) return PLAIN[status] || `The court answered with error ${status}.`;
    return Court.sentence(text);
  }

  // The presenter key lives in this tab only. It goes out as a header on the four
  // calls that run the court, and is never put in a URL or logged.
  const PRESENTER = new Set(["/api/arraign", "/api/close", "/api/appeal", "/api/expunge"]);
  const KEY = "court.key";
  Court.presenter = {
    has: () => isMock || Boolean(sessionStorage.getItem(KEY)),
    set: (k) => sessionStorage.setItem(KEY, k),
    forget: () => sessionStorage.removeItem(KEY),
    // Headers carry plain ASCII only.
    valid: (k) => /^[\x21-\x7e]{1,200}$/.test(k),
  };
  // The public site can let anyone start a trial and close the vote. Its proxy says so.
  Court.open = false;
  const bigScreen = () => Boolean(document.getElementById("stage")) && matchMedia("(min-width: 701px)").matches;
  Court.runsCourt = () => Court.presenter.has() || (Court.open && bigScreen());

  async function call(method, path, body, seconds) {
    if (isMock) return Court.mock.call(method, path, body);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), seconds * 1000);
    const headers = body ? { "Content-Type": "application/json" } : {};
    const key = PRESENTER.has(path) && sessionStorage.getItem(KEY);
    if (key) headers["X-Court-Key"] = key;
    try {
      const res = await fetch(base + path, {
        method,
        signal: ctl.signal,
        cache: "no-store",
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.ok) Court.open = res.headers.get("x-court-open") === "1";
      let data = null;
      try {
        data = await res.json();
      } catch (err) {
        if (ctl.signal.aborted) throw err;
        if (PLAIN[res.status]) throw Object.assign(new ApiError(PLAIN[res.status]), { status: res.status });
        throw Object.assign(new ApiError(`No court API at this address (status ${res.status}, not JSON).`, true), { notCourt: true });
      }
      if (PRESENTER.has(path) && (res.status === 401 || res.status === 403)) {
        Court.presenter.forget();
        const err = new ApiError("The presenter key was not accepted.");
        err.badKey = true;
        throw err;
      }
      // On the public site the proxy answers for a court that is switched off.
      if (res.status === 502 || res.status === 504 || (res.status === 503 && data && data.detail === PROXY_OFFLINE))
        throw Object.assign(new ApiError(Court.OFF, true), { status: res.status });
      if (!res.ok) throw Object.assign(new ApiError(detailOf(data, res.status)), { status: res.status });
      return data;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (ctl.signal.aborted) throw new ApiError(`No answer after ${seconds} seconds.`, path === "/api/state");
      throw new ApiError(Court.OFF, true);
    } finally {
      clearTimeout(timer);
    }
  }

  // A short gap is not news. Both pages keep the last state on screen and ask this
  // line how long the court has been silent before they say anything.
  // On the presenter's screen the court is stopped on purpose and the room must see
  // it, so a refused call counts after 1.5 seconds. A slow answer still gets six.
  const PATIENCE_MS = 6000;
  const PRESENTER_MS = 1500;
  Court.line = (() => {
    let since = 0; // when the silence began: the last answer, or the first unanswered question
    let heard = 0;
    let error = null;
    let told = false;
    // A phone that was asleep has not been listening, so its silence starts over.
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && since && !told && !Court.runsCourt()) since = Date.now();
    });
    return {
      asking() {
        const now = Date.now();
        if (!since) since = now - heard < 3000 ? heard : now;
      },
      heard() { heard = Date.now(); since = 0; error = null; told = false; },
      failed(err) { error = err; },
      // Somebody pressed a button and got no answer: that is news now.
      tell(err) { since = since || Date.now(); error = err; told = true; },
      waiting: () => Boolean(error),
      // null while there is nothing to say, else how long it has been silent.
      silence() {
        if (!since) return null;
        const ms = Date.now() - since;
        const limit = error && error.unreachable && Court.runsCourt() ? PRESENTER_MS : PATIENCE_MS;
        if (ms < limit && !told) return null;
        if (!document.hidden) told = true;
        // An address that never was a court is not a court that is switched off.
        const off = !error || (error.unreachable && !(error.notCourt && !heard));
        return { since, seconds: Math.floor(ms / 1000), message: off ? Court.OFF : error.message };
      },
    };
  })();

  // Does a real court answer on this address? The example page asks before it
  // offers a way there.
  Court.courtHere = async () => {
    try {
      const res = await fetch("/api/state", { cache: "no-store" });
      const s = res.ok ? await res.json() : null;
      return Boolean(s && s.started_at && Array.isArray(s.cases));
    } catch (err) {
      return false;
    }
  };

  Court.isMock = isMock;
  Court.api = {
    state: () => call("GET", "/api/state", null, 10),
    docket: () => call("GET", "/api/docket", null, 30),
    graph: () => call("GET", "/api/graph", null, 30),
    arraign: (sha) => call("POST", "/api/arraign", { sha }, 60),
    vote: (voter, guilty) => call("POST", "/api/vote", { voter, guilty }, 4),
    close: () => call("POST", "/api/close", {}, 120),
    appeal: (number, reason) => call("POST", "/api/appeal", { number, reason }, 180),
    expunge: (number) => call("POST", "/api/expunge", { number }, 180),
    clerk: (question) => call("POST", "/api/clerk", { question }, 180),
  };

  // Small DOM helper shared by both pages. Text goes in as text, never as HTML.
  Court.el = function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  };
  // The name a commit's case has before it is decided, by the court's naming rule.
  Court.trialName = (c) => (c.checkpoint_id ? `People v. checkpoint ${c.checkpoint_id.slice(-4)}` : `People v. commit ${c.sha.slice(0, 7)}`);
  Court.caseName = (c) => c.name || c.title || `Case ${c.number}`;
})();
