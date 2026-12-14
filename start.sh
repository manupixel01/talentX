#!/usr/bin/env bash
# Start both backend and frontend dev servers
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
cd "$ROOT_DIR"

node_supports_vite() {
  local node_bin="$1"
  local ver major minor
  ver="$("$node_bin" -v 2>/dev/null || true)"
  ver="${ver#v}"
  IFS='.' read -r major minor _ <<< "$ver"
  [[ "${major:-0}" =~ ^[0-9]+$ && "${minor:-0}" =~ ^[0-9]+$ ]] || return 1
  (( major >= 24 || (major == 22 && minor >= 12) || (major == 20 && minor >= 19) ))
}

select_compatible_node() {
  local current_node
  current_node="$(command -v node 2>/dev/null || true)"
  if [[ -n "$current_node" ]] && node_supports_vite "$current_node"; then
    return 0
  fi

  local candidate
  local candidates=(
    "/opt/homebrew/opt/node@24/bin/node"
    "/usr/local/opt/node@24/bin/node"
    "/opt/homebrew/opt/node@22/bin/node"
    "/usr/local/opt/node@22/bin/node"
    "/opt/homebrew/bin/node"
    "/usr/local/bin/node"
  )

  if [[ -d "$HOME/.nvm/versions/node" ]]; then
    local nvm_candidates=()
    for candidate in "$HOME"/.nvm/versions/node/*/bin/node; do
      [[ -x "$candidate" ]] && nvm_candidates+=("$candidate")
    done
    local i
    for (( i=${#nvm_candidates[@]}-1; i>=0; i-- )); do
      candidates+=("${nvm_candidates[$i]}")
    done
  fi

  for candidate in "${candidates[@]}"; do
    if [[ -x "$candidate" ]] && node_supports_vite "$candidate"; then
      export PATH="$(dirname "$candidate"):$PATH"
      return 0
    fi
  done

  return 1
}

# Keep user local tools available without overriding a newer Node installation.
if [[ -d "$HOME/.local/bin" && ":$PATH:" != *":$HOME/.local/bin:"* ]]; then
  export PATH="$PATH:$HOME/.local/bin"
fi

if ! select_compatible_node; then
  echo "❌ Node.js >= 20.19 (24+ recommended) is required, but found: $(node -v 2>/dev/null || echo 'none')." >&2
  echo "   Install or activate Node 24+ (e.g., brew install node@24) and try again." >&2
  exit 1
fi

if [[ ! -d "$ROOT_DIR/node_modules" || ! -d "$ROOT_DIR/backend/node_modules" || ! -d "$ROOT_DIR/frontend/node_modules" ]]; then
  echo "❌ Dependencies are missing. Run:" >&2
  echo "   npm install && npm run install:all" >&2
  exit 1
fi

LSOF_BIN="$(command -v lsof 2>/dev/null || echo /usr/sbin/lsof)"
if [[ -x "$LSOF_BIN" ]]; then
  for port in 3001 5173; do
    if pids="$("$LSOF_BIN" -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null)" && [[ -n "$pids" ]]; then
      echo "❌ Port $port is already in use (PID: ${pids//$'\n'/, }). Stop it before starting TalentX." >&2
      exit 1
    fi
  done
fi

echo "🚀 Starting TalentX (Node $(node -v))..."
echo ""
echo "  Backend API → http://localhost:3001"
echo "  Frontend    → http://localhost:5173"
echo ""
echo "  Press Ctrl+C to stop both servers"
echo ""
echo "  [NEW] To access the app from your phone or outside your network:"
echo "        Open a NEW terminal window and run: ./tunnel.sh"
echo ""

exec npm run dev
