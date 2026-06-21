#!/bin/bash
set -e

AGENT_VIEWS_DIR="$HOME/.qoder/agent-views"
QODERCLI_BIN="$HOME/.local/bin/qodercli"
QODERCLI_REAL_DIR="$HOME/.qoder/bin/qodercli"

# Find the latest qodercli version
LATEST_VERSION=$(ls "$QODERCLI_REAL_DIR" | grep -E '^qodercli-[0-9]' | sort -V | tail -1)
if [ -z "$LATEST_VERSION" ]; then
  echo "Error: Cannot find qodercli binary in $QODERCLI_REAL_DIR"
  exit 1
fi
REAL_QODERCLI="$QODERCLI_REAL_DIR/$LATEST_VERSION"
echo "Detected qodercli version: $LATEST_VERSION"

# Build the project
echo "Building agent-views..."
cd "$AGENT_VIEWS_DIR"
npm install --silent 2>/dev/null
npm run build

# Check if current qodercli is already a wrapper
if [ -f "$QODERCLI_BIN" ] && head -1 "$QODERCLI_BIN" 2>/dev/null | grep -q '^#!/bin/bash'; then
  echo "Wrapper already installed, updating..."
  # Extract REAL_QODERCLI from existing wrapper if version changed
else
  # Back up the existing symlink/binary
  echo "Backing up existing qodercli to $QODERCLI_BIN.real"
  mv "$QODERCLI_BIN" "$QODERCLI_BIN.real"
fi

# Write the wrapper script
cat > "$QODERCLI_BIN" << 'WRAPPER'
#!/bin/bash
AGENT_VIEWS_DIR="$HOME/.qoder/agent-views"

if [ "$1" = "agent-views" ]; then
  shift
  exec node "$AGENT_VIEWS_DIR/dist/index.js" "$@"
fi

# Find and run the real qodercli binary
REAL_QODERCLI=""
if [ -f "$HOME/.local/bin/qodercli.real" ]; then
  REAL_QODERCLI="$HOME/.local/bin/qodercli.real"
elif [ -f "$HOME/.qoder/bin/qodercli/qodercli-1.0.24" ]; then
  REAL_QODERCLI="$HOME/.qoder/bin/qodercli/qodercli-1.0.24"
else
  # Find latest version
  LATEST=$(ls "$HOME/.qoder/bin/qodercli/" 2>/dev/null | grep -E '^qodercli-[0-9]' | sort -V | tail -1)
  if [ -n "$LATEST" ]; then
    REAL_QODERCLI="$HOME/.qoder/bin/qodercli/$LATEST"
  fi
fi

if [ -z "$REAL_QODERCLI" ]; then
  echo "Error: Cannot find qodercli binary" >&2
  exit 1
fi

exec "$REAL_QODERCLI" "$@"
WRAPPER

chmod +x "$QODERCLI_BIN"

# If backup is a symlink, resolve it
if [ -L "$QODERCLI_BIN.real" ]; then
  RESOLVED=$(readlink -f "$QODERCLI_BIN.real")
  rm "$QODERCLI_BIN.real"
  ln -s "$RESOLVED" "$QODERCLI_BIN.real"
fi

echo ""
echo "Setup complete!"
echo "  - Agent views installed at: $AGENT_VIEWS_DIR"
echo "  - Wrapper installed at: $QODERCLI_BIN"
echo "  - Real qodercli backed up at: $QODERCLI_BIN.real"
echo ""
echo "Usage: qodercli agent-views"
