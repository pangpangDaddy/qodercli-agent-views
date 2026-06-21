#!/bin/bash
set -e

INSTALL_DIR="$HOME/.qoder/agent-views"
REPO="https://github.com/pangpangDaddy/qodercli-agent-views.git"
QODERCLI_BIN="$HOME/.local/bin/qodercli"

echo "Installing Qoder CLI Agent Views..."

# Clone or update
if [ -d "$INSTALL_DIR/.git" ]; then
  echo "  Updating existing installation..."
  cd "$INSTALL_DIR"
  git pull --quiet
else
  echo "  Cloning from GitHub..."
  git clone --quiet "$REPO" "$INSTALL_DIR"
  cd "$INSTALL_DIR"
fi

# Install dependencies and build
echo "  Installing dependencies..."
npm install --silent 2>/dev/null
echo "  Building..."
npm run build

# Install wrapper
if [ -f "$QODERCLI_BIN" ] && head -1 "$QODERCLI_BIN" 2>/dev/null | grep -q '^#!/bin/bash'; then
  echo "  Wrapper already installed, skipping."
else
  if [ -e "$QODERCLI_BIN" ]; then
    mv "$QODERCLI_BIN" "$QODERCLI_BIN.real"
    echo "  Backed up original qodercli to $QODERCLI_BIN.real"
  fi
  cat > "$QODERCLI_BIN" << 'WRAPPER'
#!/bin/bash
AGENT_VIEWS_DIR="$HOME/.qoder/agent-views"

if [ "$1" = "agent-views" ]; then
  shift
  exec node "$AGENT_VIEWS_DIR/dist/index.js" "$@"
fi

REAL_QODERCLI=""
if [ -f "$HOME/.local/bin/qodercli.real" ]; then
  REAL_QODERCLI="$HOME/.local/bin/qodercli.real"
else
  LATEST=$(ls "$HOME/.qoder/bin/qodercli/" 2>/dev/null | grep -E '^qodercli-[0-9]' | sort -V | tail -1)
  [ -n "$LATEST" ] && REAL_QODERCLI="$HOME/.qoder/bin/qodercli/$LATEST"
fi

if [ -z "$REAL_QODERCLI" ]; then
  echo "Error: Cannot find qodercli binary" >&2
  exit 1
fi

exec "$REAL_QODERCLI" "$@"
WRAPPER
  chmod +x "$QODERCLI_BIN"
  echo "  Wrapper installed at $QODERCLI_BIN"
fi

echo ""
echo "Done! Run: qodercli agent-views"
