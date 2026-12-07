#!/usr/bin/env bash
# macOS Finder double-click launcher for CN Copy Platform.
# Double-click this file in Finder to open Terminal and start dev services.

set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Ensure Node 24 / pnpm / Go in ~/.local are on PATH even in non-login shells.
if [ -f "$HOME/.zprofile" ]; then
  # shellcheck disable=SC1090
  source "$HOME/.zprofile" 2>/dev/null || true
fi
export PATH="$HOME/.local/node/bin:$HOME/.local/go/bin:$HOME/go/bin:$PATH"

bash "$SCRIPT_DIR/start.sh"
STATUS=$?

if [ "$STATUS" -ne 0 ]; then
  echo ""
  echo "[EXIT] start.sh exited with code $STATUS"
  read -r -p "Press Enter to close..."
fi
exit "$STATUS"
