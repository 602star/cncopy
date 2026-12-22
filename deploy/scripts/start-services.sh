#!/usr/bin/env bash
# ============================================================
#  CN Copy Platform - Start production services
#  Usage:  bash deploy/scripts/start-services.sh
# ============================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; NC='\033[0m'
info()  { echo -e "${GREEN}[START]${NC} $*"; }
error() { echo -e "${RED}[ERROR]${NC} $*"; exit 1; }

PID_DIR="$REPO_ROOT/.pids"
mkdir -p "$PID_DIR"

# ---- 加载 .env ----
if [ -f .env ]; then
  set -a; . .env; set +a
fi

# ---- 默认值 ----
export DATABASE_URL="${DATABASE_URL:-file:./data/cncopy.db}"
export GATEWAY_DATABASE_URL="${GATEWAY_DATABASE_URL:-$DATABASE_URL}"
export NODE_ENV="${NODE_ENV:-production}"
WEB_PORT="${WEB_PORT:-3456}"
ADMIN_PORT="${ADMIN_PORT:-3457}"
GATEWAY_PORT="${GATEWAY_PORT:-3458}"

# ---- 停止已有进程 ----
info "Stopping any existing services..."
for pidfile in "$PID_DIR"/*.pid; do
  if [ -f "$pidfile" ]; then
    PID=$(cat "$pidfile" 2>/dev/null || true)
    if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then
      kill "$PID" 2>/dev/null || true
      info "  Stopped PID $PID ($(basename "$pidfile"))"
    fi
    rm -f "$pidfile"
  fi
done

# ---- 检查构建产物 ----
if [ ! -f apps/web/.next/standalone/apps/web/server.js ]; then
  error "Web app not built. Run: pnpm build"
fi

# ---- 启动 Web (Next.js) ----
info "Starting web (port $WEB_PORT)..."
pnpm --filter @cncopy/web start > /tmp/cncopy-web.log 2>&1 &
WEB_PID=$!
echo "$WEB_PID" > "$PID_DIR/web.pid"
info "  Web PID: $WEB_PID"

# ---- 启动 Admin (Next.js) ----
# start-services.sh 已独立启动 maintenance worker，关闭 admin 内嵌维护循环避免双跑
info "Starting admin (port $ADMIN_PORT)..."
EMBEDDED_MAINTENANCE=false pnpm --filter @cncopy/admin start > /tmp/cncopy-admin.log 2>&1 &
ADMIN_PID=$!
echo "$ADMIN_PID" > "$PID_DIR/admin.pid"
info "  Admin PID: $ADMIN_PID"

# ---- 启动维护巡检 Worker（独立进程，替代原先内嵌于 admin instrumentation 的调度） ----
info "Starting maintenance worker (loop)..."
pnpm --filter @cncopy/maintenance start > /tmp/cncopy-maintenance.log 2>&1 &
MAINT_PID=$!
echo "$MAINT_PID" > "$PID_DIR/maintenance.pid"
info "  Maintenance PID: $MAINT_PID"

# ---- 启动 Gateway (Go) ----
GATEWAY_BIN="$REPO_ROOT/apps/download-gateway/bin/gateway"
if [ ! -f "$GATEWAY_BIN" ]; then
  warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
  warn "Gateway binary not found at $GATEWAY_BIN"
  warn "Build it with: cd apps/download-gateway && go build -o bin/gateway ./cmd/gateway"
else
  info "Starting gateway (port $GATEWAY_PORT)..."
  "$GATEWAY_BIN" > /tmp/cncopy-gateway.log 2>&1 &
  GW_PID=$!
  echo "$GW_PID" > "$PID_DIR/gateway.pid"
  info "  Gateway PID: $GW_PID"
fi

# ---- 等待健康检查 ----
wait_for() {
  local url="$1" name="$2" tries=0
  while [ $tries -lt 30 ]; do
    if curl -sf "$url" >/dev/null 2>&1; then
      info "  $name ready: $url"
      return 0
    fi
    sleep 1
    tries=$((tries + 1))
  done
  echo -e "${YELLOW}[WARN]${NC} $name NOT ready after 30s: $url"
  return 1
}

info "Waiting for services..."
wait_for "http://localhost:$WEB_PORT/api/health" "web"
wait_for "http://localhost:$ADMIN_PORT/api/health" "admin"
if [ -f "$GATEWAY_BIN" ]; then
  wait_for "http://localhost:$GATEWAY_PORT/healthz" "gateway"
fi

echo ""
echo -e "${GREEN}============================================================${NC}"
echo -e "${GREEN}  All services started${NC}"
echo -e "${GREEN}============================================================${NC}"
echo ""
echo "  Web:     http://localhost:$WEB_PORT"
echo "  Admin:   http://localhost:$ADMIN_PORT/admin/login"
echo "  Gateway: http://localhost:$GATEWAY_PORT/healthz"
echo ""
echo "  Logs:    /tmp/cncopy-web.log /tmp/cncopy-admin.log /tmp/cncopy-gateway.log /tmp/cncopy-maintenance.log"
echo "  Stop:    bash deploy/scripts/stop-services.sh"
echo "  Note:    GitHub 同步为 oneshot 任务，由 systemd timer（cncopy-github-sync.timer）或 cron 调度"
echo ""