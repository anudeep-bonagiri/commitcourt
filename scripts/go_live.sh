#!/bin/bash
# Put the court on the internet from this Mac, behind the guard.
#
#   scripts/go_live.sh                  start everything and print the tunnel's address
#   scripts/go_live.sh local            the same without the tunnel
#   scripts/go_live.sh restart-server   kill -9 the server and start it on the same store
#
# When the server is not running, the first two begin with a clean store and the sample data.
# The old store is kept as .live/store-before-<time>. Use restart-server to keep the memory.
# Running it again keeps what already runs. scripts/stop_live.sh stops it.
# Everything it writes is in .live/ (git-ignored), or in COURT_LIVE_DIR.
# Also read: COURT_PORT, COURT_PYTHON, COURT_ENV_FILE, COURT_DOCKET_REPO, COURT_ACTIONS, COURT_REPO.
. "$(dirname "$0")/live_common.sh"

mode=${1:-all}
case "$mode" in all | local | restart-server) ;; *) sed -n '4,6p' "$0" >&2; exit 2 ;; esac
one_at_a_time

python=${COURT_PYTHON:-}
for candidate in "$root/.venv/bin/python" "$root/../commit-court-backend/.venv/bin/python"; do
  if [ -z "$python" ] && [ -x "$candidate" ]; then python=$candidate; fi
done
[ -n "$python" ] || fail "no Python environment. Set COURT_PYTHON."
if [ -z "${COURT_ENV_FILE:-}" ] && [ -f "$root/../commit-court/.env" ]; then
  export COURT_ENV_FILE=$root/../commit-court/.env
fi
export COURT_STORE=$live/store
export COURT_DOCKET_REPO=${COURT_DOCKET_REPO:-$root/../commit-court-sample}
[ -d "$COURT_DOCKET_REPO/.git" ] || fail "the docket repo is missing. Set COURT_DOCKET_REPO."
# Real GitHub issues only when asked for on this command line.
export COURT_ACTIONS=${COURT_ACTIONS:-0}
unset COURT_RECALL

# --- Secrets. They are never printed and never put on a command line. ---

ensure_secrets() {
  touch "$secrets"
  chmod 600 "$secrets"
  local name
  for name in COURT_PROXY_SECRET COURT_PRESENTER_KEY; do
    grep -Eq "^$name=.{16,}" "$secrets" || printf '%s=%s\n' "$name" "$(openssl rand -hex 32)" >>"$secrets"
  done
  set -a
  . "$secrets"
  set +a
}

# The HTTP status of /api/state. With "secret", curl reads the header from its input.
status() { # base address, "secret" or "plain"
  local header=""
  if [ "$2" = secret ]; then header="header = \"X-Court-Proxy: $COURT_PROXY_SECRET\""; fi
  printf '%s\n' "$header" |
    curl -s -K - -o /dev/null -w '%{http_code}' --max-time 30 "$1/api/state" || true
}

# --- The server ---

start_server() {
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
    fail "port $port is in use by something else. Set COURT_PORT."
  fi
  cd "$root"
  nohup "$python" -m uvicorn server:app --host 127.0.0.1 --port "$port" --log-level warning \
    >>"$live/server.log" 2>&1 </dev/null &
  echo $! >"$live/server.pid"
}

wait_for_server() {
  local until=$((SECONDS + 180))
  while [ "$(status "http://127.0.0.1:$port" secret)" != 200 ]; do
    [ -n "$(server_pid)" ] || fail "the server exited. See $live/server.log"
    [ $SECONDS -lt $until ] || fail "the server did not answer in 180 seconds. See $live/server.log"
    sleep 0.3
  done
  if [ "$(status "http://127.0.0.1:$port" plain)" != 403 ]; then
    stop server "$(server_pid)"
    fail "the server answered without the secret, so it was stopped."
  fi
}

if [ "$mode" = restart-server ]; then
  [ -f "$COURT_STORE/.loaded" ] || fail "there is no loaded store to restart on. Use scripts/go_live.sh"
  ensure_secrets
  SECONDS=0
  if pid=$(server_pid); then
    kill -9 "$pid"
    wait_gone "$pid" 10 || fail "the server did not die."
    say "Killed the server (process $pid) with -9."
  else
    say "The server was not running."
  fi
  start_server
  wait_for_server
  say "The server is back (process $(server_pid)) after $SECONDS seconds, on the same store."
  exit 0
fi

ensure_secrets
say "Secrets are in $secrets (not shown)."

if pid=$(server_pid); then
  say "The server already runs (process $pid)."
else
  # A case left over from a rehearsal would skip the first vote on stage.
  old=""
  if [ -d "$COURT_STORE" ]; then
    old=$COURT_STORE-before-$(date +%Y%m%d-%H%M%S)
    mv "$COURT_STORE" "$old"
    say "The old store is kept as $old"
  fi
  mkdir -p "$COURT_STORE"
  # The ledger moves on with the court, or every start would allow the whole budget again.
  if [ -f "$old/budget.sqlite3" ]; then cp -p "$old/budget.sqlite3" "$COURT_STORE/"; fi
  say "Loading the statutes and the sample cases into a clean store."
  (cd "$root" && "$python" scripts/demo_cli.py load 2>>"$live/server.log") ||
    fail "loading failed. See $live/server.log"
  touch "$COURT_STORE/.loaded"
  start_server
fi
wait_for_server
say "The server answers on http://127.0.0.1:$port, and only with the secret."
if [ "$COURT_ACTIONS" = 1 ]; then say "A guilty verdict opens a real issue in ${COURT_REPO:-(COURT_REPO is not set)}."; fi

if ! awake_pid >/dev/null; then
  nohup caffeinate -is >/dev/null 2>&1 </dev/null &
  echo $! >"$live/awake.pid"
fi
say "This Mac stays awake until scripts/stop_live.sh."
if [ "$mode" = local ]; then exit 0; fi

# --- The tunnel ---

command -v cloudflared >/dev/null || fail "cloudflared is not installed."
if pid=$(tunnel_pid); then
  say "The tunnel already runs (process $pid)."
else
  : >"$live/tunnel.log"
  # No config file: one made for another tunnel would change what this one serves.
  nohup cloudflared --config /dev/null tunnel --no-autoupdate --url "http://127.0.0.1:$port" \
    >>"$live/tunnel.log" 2>&1 </dev/null &
  echo $! >"$live/tunnel.pid"
fi

no_tunnel() {
  local pid
  if pid=$(tunnel_pid); then stop tunnel "$pid"; fi
  fail "$1 The tunnel was stopped. See $live/tunnel.log"
}

address="" closed="" open=""
until=$((SECONDS + 120))
while [ "$closed" != 403 ] || [ "$open" != 200 ]; do
  [ $SECONDS -lt $until ] || no_tunnel "the tunnel did not answer as it should in 120 seconds."
  tunnel_pid >/dev/null || no_tunnel "cloudflared exited."
  sleep 1
  address=$(grep -Eo 'https://[a-z0-9-]+\.trycloudflare\.com' "$live/tunnel.log" |
    grep -v '^https://api\.' | tail -1) || continue
  closed=$(status "$address" plain)
  if [ "$closed" = 200 ]; then no_tunnel "the court answered without the secret."; fi
  if [ "$closed" = 403 ]; then open=$(status "$address" secret); fi
done
say "The tunnel answers 403 without the secret and 200 with it."
say "$address"
