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

  // FastAPI sends a string for its own errors and a list for validation errors.
  function detailOf(body, status) {
    const d = body && body.detail;
    if (typeof d === "string" && d) return d;
    if (Array.isArray(d)) return d.map((e) => (e && e.msg) || "Invalid input").join(". ");
    return `The court answered with error ${status}.`;
  }

  async function call(method, path, body, seconds) {
    if (isMock) return Court.mock.call(method, path, body);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), seconds * 1000);
    try {
      const res = await fetch(base + path, {
        method,
        signal: ctl.signal,
        cache: "no-store",
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      let data = null;
      try {
        data = await res.json();
      } catch (err) {
        if (ctl.signal.aborted) throw err;
        throw new ApiError(`No court API at this address (status ${res.status}, not JSON).`, true);
      }
      if (!res.ok) throw new ApiError(detailOf(data, res.status));
      return data;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (ctl.signal.aborted) throw new ApiError(`No answer after ${seconds} seconds.`, path === "/api/state");
      throw new ApiError("The court server is not reachable.", true);
    } finally {
      clearTimeout(timer);
    }
  }

  Court.isMock = isMock;
  Court.api = {
    state: () => call("GET", "/api/state", null, 10),
    docket: () => call("GET", "/api/docket", null, 30),
    graph: () => call("GET", "/api/graph", null, 30),
    arraign: (sha) => call("POST", "/api/arraign", { sha }, 60),
    vote: (voter, guilty) => call("POST", "/api/vote", { voter, guilty }, 15),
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
