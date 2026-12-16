"""The Vercel function, run by node against a STUB court on this Mac. Secrets are invented."""

import json
import shutil
import subprocess
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from court.config import ROOT

pytestmark = pytest.mark.skipif(not shutil.which("node"), reason="node is not installed")
FUNCTION = ROOT / "deploy" / "vercel" / "api" / "[...path].js"
RUN = """
const { pathToFileURL } = await import("node:url");
const [file, path, method, headers, body] = JSON.parse(process.argv[1]);
const court = await import(pathToFileURL(file));
const answer = await court[method](new Request("https://site.test" + path, {
  method, headers, body: body ?? undefined }));
console.log(JSON.stringify({ status: answer.status, body: await answer.text(),
  headers: Object.fromEntries(answer.headers) }));
"""
SECRET = uuid.uuid4().hex


@pytest.fixture
def stub_origin():
    seen = []

    class Stub(BaseHTTPRequestHandler):
        kind, wait = "application/json", threading.Event()

        def do_GET(self):
            size = int(self.headers.get("content-length") or 0)
            seen.append((self.command, self.path, dict(self.headers), self.rfile.read(size)))
            if self.path == "/api/graph":
                Stub.wait.wait(3)
            self.send_response(402)
            self.send_header("Content-Type", Stub.kind)
            self.send_header("Set-Cookie", "court_device=invented; HttpOnly")
            self.send_header("Retry-After", "7")
            self.end_headers()
            self.wfile.write(b'{"detail": "STUB."}')

        do_POST = do_GET

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Stub)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}", seen, Stub
    Stub.wait.set()
    server.shutdown()


def call(origin, path, method="GET", headers=None, body=None, **env):
    env = {"COURT_ORIGIN": origin, "COURT_PROXY_SECRET": SECRET, **env}
    done = subprocess.run(
        [shutil.which("node"), "--input-type=module", "-e", RUN,
         json.dumps([str(FUNCTION), path, method, headers or {}, body])],
        env=env, capture_output=True, text=True, timeout=30, check=False,
    )  # fmt: skip
    assert done.returncode == 0, done.stderr
    return json.loads(done.stdout)


def test_forwards_to_a_stub_court_and_drops_forged_headers(stub_origin):
    origin, seen, _ = stub_origin
    answer = call(origin, "/api/vote?x=1", "POST", {
        "content-type": "application/json", "cookie": "court_device=a", "x-court-key": "key",
        "x-court-proxy": "forged", "x-court-client": "6.6.6.6", "x-other": "no",
        "x-vercel-forwarded-for": "203.0.113.7",
    }, '{"guilty": true}')  # fmt: skip
    ((method, path, headers, body),) = seen
    headers = {k.lower(): v for k, v in headers.items()}
    assert (method, path, body) == ("POST", "/api/vote", b'{"guilty": true}')
    assert headers["x-court-proxy"] == SECRET
    assert headers["x-court-client"] == "203.0.113.7"
    assert (headers["cookie"], headers["x-court-key"]) == ("court_device=a", "key")
    assert "x-other" not in headers
    assert answer["status"] == 402 and json.loads(answer["body"]) == {"detail": "STUB."}
    assert answer["headers"]["set-cookie"].startswith("court_device=")
    assert answer["headers"]["retry-after"] == "7"
    assert answer["headers"]["cache-control"] == "no-store"


def test_open_key_starts_trials_but_never_erases_or_leaks(stub_origin):
    origin, seen, _ = stub_origin
    key = uuid.uuid4().hex
    for path in ("/api/arraign", "/api/close", "/api/appeal", "/api/expunge", "/api/vote"):
        answer = call(origin, path, "POST", body="{}", COURT_OPEN_KEY=key)
        assert key not in json.dumps(answer)
        assert answer["headers"]["x-court-open"] == "1"
    sent = {path: {k.lower(): v for k, v in headers.items()} for _, path, headers, _ in seen}
    with_key = {path for path, headers in sent.items() if headers.get("x-court-key") == key}
    assert with_key == {"/api/arraign", "/api/close"}


def test_only_the_paths_of_the_contract(stub_origin):
    origin, seen, _ = stub_origin
    assert call(origin, "/api/docs")["status"] == 404
    assert call(origin, "/api/constructor")["status"] == 404
    assert call(origin, "/api/vote")["status"] == 405
    assert call(origin, "/api/clerk", "POST", body="x" * 8193)["status"] == 413
    assert seen == []


def test_offline_and_slow(stub_origin):
    origin, _, stub = stub_origin
    offline = {"detail": "The court is offline."}
    for address in ("", "http://127.0.0.1:1", "http://example.com"):
        answer = call(address, "/api/state")
        assert (answer["status"], json.loads(answer["body"])) == (503, offline)
    assert call(origin, "/api/graph", COURT_TIMEOUT_MS="300")["status"] == 504
    stub.kind = "text/html"  # a tunnel's own error page
    assert call(origin, "/api/state")["status"] == 503
