#!/usr/bin/env bash
# One script for the whole app: decision engine (Python, :8000) + web app (Next.js, :3000).
#   ./start.sh            start both (same as `start`)
#   ./start.sh stop       stop both
#   ./start.sh status     what is running, on which ports
#   ./start.sh restart
#   ./start.sh logs       follow both logs
# Ports: WEB_PORT / ENGINE_PORT (defaults 3000 / 8000). If a port is taken by something that is
# not ours, the next free port is used and the web app is pointed at the engine automatically.
# Our own previous run is detected through .run/*.pid and is never started twice.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUN="$ROOT/.run"
WEB_PORT="${WEB_PORT:-3000}"
ENGINE_PORT="${ENGINE_PORT:-8000}"
NODE20="$ROOT/.tools/node20/bin"
mkdir -p "$RUN"

red() { printf '\033[31m%s\033[0m\n' "$*"; }
grn() { printf '\033[32m%s\033[0m\n' "$*"; }
ylw() { printf '\033[33m%s\033[0m\n' "$*"; }

# A pid file holds the *session id* of what we started (setsid), so npx -> node -> next-server
# children are all found and stopped together, and nothing outside our session is touched.
alive() { [[ -s "$1" ]] && pgrep -s "$(cat "$1")" >/dev/null 2>&1; }
listener_pid() { ss -ltnp 2>/dev/null | awk -v p=":$1\$" '$4 ~ p' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2; }
record_session() { # name port: remember the session of whoever listens on the port
  local pid; pid=$(listener_pid "$2"); [[ -n "$pid" ]] && ps -o sid= -p "$pid" | tr -d ' ' >"$RUN/$1.pid"
  return 0
}
port_in_use() { ss -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$"; }
port_owner() { ss -ltnp 2>/dev/null | awk -v p=":$1\$" '$4 ~ p {print $NF}' | head -1; }
free_port() { local p=$1; while port_in_use "$p"; do p=$((p + 1)); done; echo "$p"; }

# Stops everything in the session we started, then reports if the port is still taken.
stop_one() { # name pidfile port
  local name=$1 pidfile=$2 port=$3
  if alive "$pidfile"; then
    local sid; sid=$(cat "$pidfile")
    pkill -s "$sid" 2>/dev/null
    for _ in $(seq 1 50); do pgrep -s "$sid" >/dev/null || break; sleep 0.2; done
    pgrep -s "$sid" >/dev/null && { pkill -9 -s "$sid"; ylw "$name needed SIGKILL"; }
    grn "stopped $name"
  else
    echo "$name not running"
  fi
  rm -f "$pidfile"
  [[ -n "$port" ]] && port_in_use "$port" && ylw "note: port $port is still used by someone else: $(port_owner "$port")"
}

spawn() { # name dir command...: own session, output to .run/name.log
  local name=$1 dir=$2; shift 2
  cd "$dir" && setsid "$@" >"$RUN/$name.log" 2>&1 </dev/null &
  cd "$ROOT"
}

wait_http() { # url seconds
  for _ in $(seq 1 "$2"); do curl -fsS -o /dev/null "$1" 2>/dev/null && return 0; sleep 1; done
  return 1
}

cmd_stop() {
  # PGlite is single-process: the web server must be fully gone before anything else opens the database.
  stop_one web "$RUN/web.pid" "$(cat "$RUN/web.port" 2>/dev/null)"
  stop_one engine "$RUN/engine.pid" "$(cat "$RUN/engine.port" 2>/dev/null)"
  rm -f "$RUN"/*.port
}

cmd_status() {
  for n in engine web; do
    if alive "$RUN/$n.pid"; then
      local p; p=$(cat "$RUN/$n.port"); grn "$n  running  http://localhost:$p"
    else
      red "$n  stopped"
    fi
  done
}

cmd_start() {
  # --- preflight -----------------------------------------------------------------------------
  command -v python3 >/dev/null || { red "python3 not found"; exit 1; }
  python3 -c "import uvicorn, fastapi, numpy, scipy" 2>/dev/null \
    || { red "Python deps missing:  pip install numpy scipy fastapi uvicorn pytest"; exit 1; }
  [[ -x "$NODE20/node" ]] && export PATH="$NODE20:$PATH"
  local major; major=$(node -v 2>/dev/null | sed 's/v\([0-9]*\).*/\1/')
  [[ -n "$major" && "$major" -ge 20 ]] || { red "Node >= 20.9 needed (found: $(node -v 2>/dev/null || echo none)). Put it in .tools/node20 or on PATH."; exit 1; }
  [[ -d "$ROOT/web/node_modules" ]] || { ylw "installing web dependencies"; (cd "$ROOT/web" && npm install --before=2026-11-13) || exit 1; }
  [[ -f "$ROOT/web/.env.local" ]] || cp "$ROOT/web/.env.example" "$ROOT/web/.env.local"

  local lock="$ROOT/web/.data/pglite.lock" holder
  holder=$(cat "$lock" 2>/dev/null || true)
  if [[ -n "$holder" ]] && kill -0 "$holder" 2>/dev/null && ! alive "$RUN/web.pid"; then
    red "the local database (PGlite) is held by pid $holder ($(ps -o cmd= -p "$holder" | cut -c1-60)). It is single-process."
    red "stop that process first (kill $holder) and run ./start.sh again."; exit 1
  fi

  # --- engine --------------------------------------------------------------------------------
  local eport
  if alive "$RUN/engine.pid"; then
    eport=$(cat "$RUN/engine.port"); ylw "engine already running on :$eport"
  else
    eport=$(free_port "$ENGINE_PORT")
    [[ "$eport" != "$ENGINE_PORT" ]] && ylw "port $ENGINE_PORT is busy ($(port_owner "$ENGINE_PORT")); engine will use :$eport"
    spawn engine "$ROOT" python3 -m uvicorn api:app --host 127.0.0.1 --port "$eport"
    echo "$eport" >"$RUN/engine.port"
    wait_http "http://127.0.0.1:$eport/health" 90 && record_session engine "$eport" || { red "engine did not come up, see $RUN/engine.log"; tail -n 15 "$RUN/engine.log"; pkill -f "uvicorn api:app --host 127.0.0.1 --port $eport"; exit 1; }
    grn "engine ready   http://127.0.0.1:$eport"
  fi

  # --- web -----------------------------------------------------------------------------------
  local wport
  if alive "$RUN/web.pid"; then
    wport=$(cat "$RUN/web.port"); ylw "web already running on :$wport"
  else
    wport=$(free_port "$WEB_PORT")
    [[ "$wport" != "$WEB_PORT" ]] && ylw "port $WEB_PORT is busy ($(port_owner "$WEB_PORT")); web will use :$wport"
    # webpack: the native SWC/Turbopack binary does not load on older glibc (see README).
    ENGINE_URL="http://127.0.0.1:$eport" spawn web "$ROOT/web" npx next dev --webpack -p "$wport"
    echo "$wport" >"$RUN/web.port"
    wait_http "http://127.0.0.1:$wport/api/health" 180 && record_session web "$wport" || { red "web did not come up, see $RUN/web.log"; tail -n 20 "$RUN/web.log"; cmd_stop; exit 1; }
    grn "web ready      http://localhost:$wport"
  fi
  echo
  grn "Dukaan CFO is running  →  http://localhost:$wport      (stop with: ./start.sh stop)"
}

case "${1:-start}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  status) cmd_status ;;
  restart) cmd_stop; cmd_start ;;
  logs) tail -n 30 -f "$RUN/engine.log" "$RUN/web.log" ;;
  *) echo "usage: $0 [start|stop|status|restart|logs]"; exit 2 ;;
esac
