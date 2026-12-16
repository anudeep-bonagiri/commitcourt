// Forwards the court's API to the one machine that holds the key and the memory.
// Settings on Vercel: COURT_ORIGIN (the tunnel's https address) and COURT_PROXY_SECRET.
// With COURT_OPEN_KEY set, anyone may start a trial and close the vote: the key is added
// here and never reaches the browser. Appeals and expunging still need the visitor's own key.

const ALLOWED = {
  "/api/state": "GET",
  "/api/docket": "GET",
  "/api/graph": "GET",
  "/api/arraign": "POST",
  "/api/vote": "POST",
  "/api/close": "POST",
  "/api/appeal": "POST",
  "/api/expunge": "POST",
  "/api/clerk": "POST",
};
const OPEN_TO_ALL = new Set(["/api/arraign", "/api/close"]);
const PASSED_ON = ["content-type", "cookie", "x-court-key"];
const PASSED_BACK = ["content-type", "retry-after"];
const MAX_BODY = 8192;
const TIMEOUT_MS = Number(process.env.COURT_TIMEOUT_MS) || 55000; // below maxDuration in vercel.json

function say(status, detail, headers = {}) {
  return Response.json({ detail }, { status, headers: { "cache-control": "no-store", ...headers } });
}

const offline = () => say(503, "The court is offline.", { "retry-after": "10" });

// Only https, so the secret is never sent in the clear. Plain http is for a local test.
function originOf(raw) {
  try {
    const url = new URL(raw);
    const local = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    return url.protocol === "https:" || (local && url.protocol === "http:") ? url.origin : null;
  } catch {
    return null;
  }
}

async function readBody(request) {
  const parts = [];
  let size = 0;
  for await (const part of request.body ?? []) {
    size += part.length;
    if (size > MAX_BODY) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function forward(request) {
  const { pathname } = new URL(request.url, "http://court.invalid");
  // The path that goes out is our own text from the list, never the visitor's.
  const known = Object.entries(ALLOWED).find(([path]) => path === pathname);
  if (!known) return say(404, "There is no such page at the court.");
  const [path, method] = known;
  if (request.method !== method) return say(405, "The court does not do that here.", { allow: method });

  const origin = originOf(process.env.COURT_ORIGIN);
  const secret = process.env.COURT_PROXY_SECRET;
  if (!origin || !secret) return offline();

  // A fresh set of headers: whatever else the visitor sent, X-Court-Proxy included, stays here.
  const headers = new Headers();
  for (const name of PASSED_ON) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const openKey = process.env.COURT_OPEN_KEY;
  if (openKey && OPEN_TO_ALL.has(path) && !headers.has("x-court-key")) headers.set("x-court-key", openKey);
  headers.set("x-court-proxy", secret);
  // Vercel overwrites these two, so a visitor cannot choose them.
  const client = request.headers.get("x-vercel-forwarded-for") || request.headers.get("x-real-ip") || "";
  headers.set("x-court-client", client.split(",")[0].trim());

  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const body = method === "POST" ? await readBody(request) : undefined;
    if (body === null) return say(413, "The request is too large.");
    const answer = await fetch(origin + path, {
      method, headers, body, signal, redirect: "manual", cache: "no-store",
    });
    // The court always answers in JSON. Anything else is the tunnel's own error page.
    if (!(answer.headers.get("content-type") || "").includes("application/json")) return offline();
    const back = new Headers({ "cache-control": "no-store" });
    for (const name of PASSED_BACK) {
      const value = answer.headers.get(name);
      if (value) back.set(name, value);
    }
    if (openKey) back.set("x-court-open", "1");
    for (const cookie of answer.headers.getSetCookie()) back.append("set-cookie", cookie);
    return new Response(await answer.arrayBuffer(), { status: answer.status, headers: back });
  } catch {
    // The error may name the origin, so it is neither returned nor logged.
    return signal.aborted ? say(504, "The court took too long to answer.") : offline();
  }
}

export const GET = forward;
export const POST = forward;
