// API client for the Grudge backend. Every reaction, price, mood and graph edge
// shown in the UI comes back from these calls; nothing is decided in the browser.
//
//   POST /api/act   {character, action} -> {decision:{price_multiplier, refuse, line, memories_used}, event_id}
//   GET  /api/state -> {characters:[{name, role, emoji, price_multiplier, mood}], events:[{id, text, status}]}
//   GET  /api/graph -> {nodes:[{id, label, type}], edges:[{source, target, label}], highlight:[node ids]}
//   POST /api/reset
//   POST /api/aldous {question} -> {answer, checkpoint_id, sources:[str]}
//
// URL switches:
//   ?mock=1  always use mock.js
//   ?mock=0  never fall back to mock.js, show the API error instead
//   ?api=http://localhost:8000  call a backend on another local port
(function () {
  "use strict";

  const Grudge = (window.Grudge = window.Grudge || {});
  const params = new URLSearchParams(window.location.search);
  const mockParam = params.get("mock");

  const TIMEOUT_MS = { state: 15000, graph: 20000, act: 90000, reset: 180000, aldous: 120000, probe: 4000 };

  // Statuses a plain static file server answers with when there is no backend behind /api.
  const NO_BACKEND_STATUSES = new Set([404, 405, 501]);

  class ApiError extends Error {
    constructor(message, { status = 0, unreachable = false } = {}) {
      super(message);
      this.name = "ApiError";
      this.status = status;
      this.unreachable = unreachable;
    }
  }

  // Only a local backend may be targeted through ?api=, so a shared link cannot
  // point the page at somebody else's server.
  function resolveBase() {
    const raw = params.get("api");
    if (!raw) return "";
    try {
      const url = new URL(raw);
      const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
      if (local && url.protocol === "http:") return url.origin; // matches connect-src in index.html
    } catch (err) {
      // fall through to the warning below
    }
    console.warn("Ignoring ?api= value: only http://localhost or http://127.0.0.1 is allowed.");
    return "";
  }

  const base = resolveBase();

  async function request(method, path, body, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(base + path, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === "AbortError") {
        throw new ApiError(`${method} ${path} timed out after ${Math.round(timeoutMs / 1000)}s`, { unreachable: true });
      }
      throw new ApiError(`${method} ${path} could not reach the server`, { unreachable: true });
    }

    try {
      if (!res.ok) {
        let detail = "";
        try {
          const data = await res.json();
          if (data && typeof data.detail === "string") detail = `: ${data.detail}`;
        } catch (err) {
          // error body was not JSON, the status alone will do
        }
        throw new ApiError(`${method} ${path} failed (HTTP ${res.status})${detail}`, {
          status: res.status,
          unreachable: NO_BACKEND_STATUSES.has(res.status),
        });
      }
      try {
        return await res.json();
      } catch (err) {
        throw new ApiError(`${method} ${path} did not return JSON`, { status: res.status, unreachable: true });
      }
    } finally {
      clearTimeout(timer);
    }
  }

  function createLiveClient() {
    return {
      act(character, action) {
        return request("POST", "/api/act", { character, action }, TIMEOUT_MS.act);
      },
      async state(opts) {
        const data = await request("GET", "/api/state", null, (opts && opts.timeoutMs) || TIMEOUT_MS.state);
        if (!data || !Array.isArray(data.characters)) {
          throw new ApiError("GET /api/state returned an unexpected shape", { unreachable: true });
        }
        return data;
      },
      graph() {
        return request("GET", "/api/graph", null, TIMEOUT_MS.graph);
      },
      reset() {
        return request("POST", "/api/reset", null, TIMEOUT_MS.reset);
      },
      aldous(question) {
        return request("POST", "/api/aldous", { question }, TIMEOUT_MS.aldous);
      },
    };
  }

  // mock.js is only fetched when mock mode is active, so the real app never ships fake data.
  function loadMockClient() {
    return new Promise((resolve, reject) => {
      if (Grudge.createMockClient) {
        resolve(Grudge.createMockClient());
        return;
      }
      const script = document.createElement("script");
      script.src = "mock.js";
      script.onload = () => resolve(Grudge.createMockClient());
      script.onerror = () => reject(new Error("mock.js failed to load"));
      document.head.append(script);
    });
  }

  // Decides between the live backend and mock.js.
  // Resolves to {client, mode: "live"|"mock", reason?, state?, error?}.
  Grudge.connect = async function connect() {
    if (mockParam === "1") {
      return { client: await loadMockClient(), mode: "mock", reason: "requested with ?mock=1" };
    }
    const live = createLiveClient();
    try {
      const state = await live.state({ timeoutMs: TIMEOUT_MS.probe });
      return { client: live, mode: "live", state };
    } catch (err) {
      // A backend that answers with an error is a real problem to show, not a reason to fake data.
      if (mockParam === "0" || !err.unreachable) return { client: live, mode: "live", error: err };
      return { client: await loadMockClient(), mode: "mock", reason: "API unreachable" };
    }
  };

  Grudge.ApiError = ApiError;
})();
