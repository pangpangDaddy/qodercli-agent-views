#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
BIN_DIR="${HOME}/.local/bin"

command -v qodercli >/dev/null || { echo "Error: qodercli is not installed or not on PATH" >&2; exit 1; }
command -v tmux >/dev/null || { echo "Error: tmux is required" >&2; exit 1; }
command -v node >/dev/null || { echo "Error: Node.js is required" >&2; exit 1; }

# v1.0 replaced qodercli with a wrapper. Restore the newest managed Qoder
# binary when that exact legacy wrapper is still present.
QODERCLI_PATH="$(command -v qodercli)"
if head -c 512 "$QODERCLI_PATH" 2>/dev/null | grep -aq 'AGENT_VIEWS_DIR=.*\.qoder/agent-views'; then
  QODERCLI_REAL_DIR="$HOME/.qoder/bin/qodercli"
  LATEST_QODERCLI="$(node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const dir = process.argv[1];
    try {
      const names = fs.readdirSync(dir)
        .filter(name => /^qodercli-[0-9]/.test(name))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (names.length) process.stdout.write(path.join(dir, names.at(-1)));
    } catch {}
  ' "$QODERCLI_REAL_DIR")"
  if [ -n "$LATEST_QODERCLI" ]; then
    ln -sfn "$LATEST_QODERCLI" "$QODERCLI_PATH"
    echo "Restored Qoder CLI: $QODERCLI_PATH -> $LATEST_QODERCLI"
  elif [ -e "$QODERCLI_PATH.real" ]; then
    mv -f "$QODERCLI_PATH.real" "$QODERCLI_PATH"
    echo "Restored Qoder CLI from: $QODERCLI_PATH.real"
  else
    echo "Error: legacy qodercli wrapper found, but the original Qoder CLI is unavailable" >&2
    exit 1
  fi
fi

cd "$ROOT"
npm install
npm run build
mkdir -p "$BIN_DIR"
ln -sfn "$ROOT/bin/qoder-agents" "$BIN_DIR/qoder-agents"

echo "Installed: $BIN_DIR/qoder-agents"
echo "Run: qoder-agents"
