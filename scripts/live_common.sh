# Shared by go_live.sh and stop_live.sh. Works with the bash 3.2 that macOS ships.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
live=${COURT_LIVE_DIR:-$root/.live}
port=${COURT_PORT:-8100}
secrets=$live/secrets.env
umask 077 # logs, ids and secrets are for this user only
mkdir -p "$live"

say() { printf '%s\n' "$*"; }
fail() { printf 'Stopped: %s\n' "$*" >&2; exit 1; }

# The id in this file, when that process is still the one we started.
running() { # name, words its command line must contain
  local pid
  pid=$(cat "$live/$1.pid" 2>/dev/null) || return 1
  [ -n "$pid" ] || return 1
  case "$(ps -p "$pid" -o command= 2>/dev/null)" in
    *"$2"*) printf '%s' "$pid" ;;
    *) return 1 ;;
  esac
}
server_pid() { running server "uvicorn server:app --host 127.0.0.1 --port $port"; }
tunnel_pid() { running tunnel "cloudflared"; }
awake_pid() { running awake "caffeinate"; }

wait_gone() { # process id, seconds
  local left=$(($2 * 10))
  while kill -0 "$1" 2>/dev/null; do
    [ "$left" -gt 0 ] || return 1
    left=$((left - 1))
    sleep 0.1
  done
}

stop() { # name, process id
  kill "$2" 2>/dev/null || true
  wait_gone "$2" 10 || { kill -9 "$2" 2>/dev/null || true; wait_gone "$2" 10; }
  rm -f "$live/$1.pid"
}

one_at_a_time() {
  shlock -f "$live/lock" -p $$ || fail "another go_live or stop_live is still working."
  trap 'rm -f "$live/lock"' EXIT
}
