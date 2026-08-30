#!/usr/bin/env bash
# ============================================================
#  CN Copy Platform - Stop production services
#  Usage:  bash deploy/scripts/stop-services.sh
# ============================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PID_DIR="$REPO_ROOT/.pids"

GREEN='\033[0;32m'; RED='\033[0;31m'; NC='\033[0m'
info() { echo -e "${GREEN}[STOP]${NC} $*"; }

STOPPED=0

for pidfile in "$PID_DIR"/*.pid; do
  if [ -f "$pidfile" ]; then
    SVC_NAME=$(basename "$pidfile" .pid)
    PID=$(cat "$pidfile" 2>/dev/null || true)
    if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
      info "Stopping $SVC_NAME (PID $PID)..."
      kill "$PID" 2>/dev/null || true
      # 等待优雅退出
      for i in $(seq 1 10); do
        if ! kill -0 "$PID" 2>/dev/null; then
          info "  $SVC_NAME stopped."
          STOPPED=$((STOPPED + 1))
          break
        fi
        sleep 1
      done
      # 强制终止
      if kill -0 "$PID" 2>/dev/null; then
        kill -9 "$PID" 2>/dev/null || true
        info "  $SVC_NAME force-killed."
        STOPPED=$((STOPPED + 1))
      fi
    else
      info "$SVC_NAME already stopped."
    fi
    rm -f "$pidfile"
  fi
done

if [ "$STOPPED" -eq 0 ] && [ ! "$(ls -A "$PID_DIR" 2>/dev/null)" ]; then
  info "No running services found."
else
  info "All services stopped ($STOPPED processes)."
fi