#!/usr/bin/env bash
# Niarb — jeden skrypt startowy: backend (FastAPI) + frontend (Vite) + powłoka Electrobun.
#
#   ./run.sh              backend + vite + okno aplikacji (Electrobun, z HMR)
#   ./run.sh --web        backend + vite, bez powłoki desktopowej (http://localhost:5173)
#   ./run.sh --backend    sam backend
#   ./run.sh --free-ports ubij cudze procesy siedzące na portach Niarba i startuj
#
# Interpreter jest dokładnie jeden: ./.venv (Python 3.10), przypięty przez
# backend/requirements.txt. Nigdy nie odpalać backendu na systemowym pythonie.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
PY="$ROOT/.venv/bin/python"
BACKEND_PORT="${NIARB_PORT:-8645}"
VITE_PORT=5173   # zaszyte w vite.config.ts i src/bun/index.ts — nie zmieniać w jednym miejscu

MODE=app
FREE_PORTS=0
for arg in "$@"; do
  case "$arg" in
    --web)        MODE=web ;;
    --backend)    MODE=backend ;;
    --free-ports) FREE_PORTS=1 ;;
    -h|--help)    sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *)            echo "Nieznany argument: $arg (użyj --web, --backend, --free-ports, -h)" >&2; exit 2 ;;
  esac
done

log()  { printf '\033[1;36m[niarb]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[niarb]\033[0m %s\n' "$*" >&2; }
err()  { printf '\033[1;31m[niarb]\033[0m %s\n' "$*" >&2; }

PIDS=()
cleanup() {
  trap - EXIT INT TERM
  for pid in "${PIDS[@]:-}"; do
    [ -n "${pid:-}" ] && kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
  log "zatrzymane"
}
trap cleanup EXIT INT TERM

# ---------- porty: KTO na nich siedzi, nie tylko czy ktoś siedzi ----------
# Zwraca PIDy nasłuchujące na porcie — na WSZYSTKICH adresach (IPv4 i IPv6).
# Samo "port zajęty" nie wystarcza: cudzy serwer na 127.0.0.1 potrafi
# przepchnąć nasze vite na [::1], a przeglądarka/Electrobun pójdą po IPv4
# i załadują cudzą aplikację.
port_pids() {
  ss -lptnH "sport = :$1" 2>/dev/null \
    | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u
}

describe_pid() {
  local pid="$1" cwd cmd
  cwd="$(readlink "/proc/$pid/cwd" 2>/dev/null || echo '?')"
  cmd="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || echo '?')"
  printf '    pid %s  %s\n      cwd: %s\n' "$pid" "${cmd% }" "$cwd"
}

# Czy proces należy do TEGO projektu? (cwd pod $ROOT)
pid_is_ours() {
  local cwd
  cwd="$(readlink "/proc/$1/cwd" 2>/dev/null || echo '')"
  [ -n "$cwd" ] && [ "${cwd#"$ROOT"}" != "$cwd" ]
}

# Echo: "free" | "ours" | "foreign"; przy foreign wypisuje winowajców.
inspect_port() {
  local port="$1" label="$2" pids ours=0 foreign=()
  mapfile -t pids < <(port_pids "$port")
  [ "${#pids[@]}" -eq 0 ] && { echo free; return; }
  for pid in "${pids[@]}"; do
    if pid_is_ours "$pid"; then ours=1; else foreign+=("$pid"); fi
  done
  if [ "${#foreign[@]}" -gt 0 ]; then
    if [ "$FREE_PORTS" -eq 1 ]; then
      warn "port $port ($label) zajęty przez obcy proces — ubijam (--free-ports):"
      for pid in "${foreign[@]}"; do describe_pid "$pid" >&2; kill "$pid" 2>/dev/null || true; done
      sleep 1
      [ "$ours" -eq 1 ] && { echo restart; return; }
      echo free; return
    fi
    err "port $port ($label) jest zajęty przez proces spoza tego projektu:"
    for pid in "${foreign[@]}"; do describe_pid "$pid" >&2; done
    if [ "$ours" -eq 1 ]; then
      err "  ...a nasz serwer wisi obok na drugim stosie adresów — okno załaduje CUDZĄ aplikację."
    fi
    err "  Napraw: ./run.sh --free-ports   (albo ubij ręcznie: kill ${foreign[*]})"
    exit 1
  fi
  echo ours
}

# ---------- backend ----------
start_backend() {
  local state; state="$(inspect_port "$BACKEND_PORT" backend)"
  if [ "$state" = ours ]; then
    log "backend już działa na :$BACKEND_PORT — pomijam start"
    return
  fi
  [ "$state" = restart ] && { warn "ubity obcy proces obok naszego backendu — ubijam i nasz, żeby wstał czysto"
                              for p in $(port_pids "$BACKEND_PORT"); do kill "$p" 2>/dev/null || true; done; sleep 1; }

  if [ ! -x "$PY" ]; then
    err "brak $PY"
    err "utwórz venv (patrz nagłówek backend/requirements.txt):"
    err "  /usr/bin/python3.10 -m venv --without-pip .venv"
    err "  curl -sS https://bootstrap.pypa.io/pip/get-pip.py | .venv/bin/python"
    err "  .venv/bin/python -m pip install -r backend/requirements.txt"
    exit 1
  fi
  if ! "$PY" -c "import fastapi, uvicorn, numpy, nibabel, nilearn" >/dev/null 2>&1; then
    err "$PY nie ma wymaganych pakietów. Uruchom:"
    err "  $PY -m pip install -r backend/requirements.txt"
    exit 1
  fi

  log "backend → http://localhost:$BACKEND_PORT"
  ( cd "$ROOT/backend" && NIARB_PORT="$BACKEND_PORT" exec "$PY" server.py ) &
  PIDS+=($!)

  for _ in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:$BACKEND_PORT/openapi.json" 2>/dev/null | grep -q '"title":"Niarb Backend"'; then
      log "backend gotowy (potwierdzony jako Niarb Backend)"
      return
    fi
    sleep 0.5
  done
  err "backend nie wstał w 30 s albo na :$BACKEND_PORT odpowiada coś innego niż Niarb"
  exit 1
}

# ---------- frontend ----------
start_vite() {
  local state; state="$(inspect_port "$VITE_PORT" vite)"
  if [ "$state" = ours ]; then
    log "vite już działa na :$VITE_PORT — pomijam start"
    return
  fi
  [ "$state" = restart ] && { warn "ubity obcy proces obok naszego vite — restartuję i nasz"
                              for p in $(port_pids "$VITE_PORT"); do kill "$p" 2>/dev/null || true; done; sleep 1; }

  if [ ! -d "$ROOT/node_modules" ]; then
    log "brak node_modules — bun install"
    ( cd "$ROOT" && bun install )
  fi

  log "frontend (vite) → http://localhost:$VITE_PORT"
  # --host 127.0.0.1 + --strictPort: albo dostajemy TEN adres, po który pójdzie
  # Electrobun/przeglądarka, albo vite ma paść głośno. Bez tego vite potrafi
  # wylądować tylko na [::1] i użytkownik ogląda cudzą apkę z IPv4.
  ( cd "$ROOT" && exec bunx vite --port "$VITE_PORT" --strictPort --host 127.0.0.1 ) &
  PIDS+=($!)

  for _ in $(seq 1 60); do
    # Fingerprint: to musi być NASZ dev server (vite root = src/mainview).
    if curl -fsS "http://127.0.0.1:$VITE_PORT/components/layout/Sidebar.tsx" >/dev/null 2>&1; then
      log "vite gotowy (potwierdzony jako frontend Niarba)"
      return
    fi
    sleep 0.5
  done
  err "vite nie wstał w 30 s albo na :$VITE_PORT odpowiada obcy serwer"
  exit 1
}

hold() {
  if [ "${#PIDS[@]}" -eq 0 ]; then
    log "wszystko już działa — ten skrypt nie ma czego pilnować, kończę"
    exit 0
  fi
  wait
}

case "$MODE" in
  backend)
    start_backend
    hold
    ;;
  web)
    start_backend
    start_vite
    log "otwórz http://localhost:$VITE_PORT — Ctrl+C kończy oba procesy"
    hold
    ;;
  app)
    start_backend
    start_vite
    log "buduję i odpalam powłokę Electrobun (Ctrl+C kończy wszystko)"
    ( cd "$ROOT" && bun run dev )
    ;;
esac
