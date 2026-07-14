#!/usr/bin/env bash
set -euo pipefail

INSTALL_DIR="${QODER_AGENT_VIEWS_DIR:-$HOME/.qoder/agent-views}"
REPO="${QODER_AGENT_VIEWS_REPO:-https://github.com/pangpangDaddy/qodercli-agent-views.git}"

if [ -d "$INSTALL_DIR/.git" ]; then
  git -C "$INSTALL_DIR" pull --ff-only
else
  git clone "$REPO" "$INSTALL_DIR"
fi

exec "$INSTALL_DIR/setup.sh"
