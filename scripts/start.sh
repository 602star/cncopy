#!/usr/bin/env bash
# ============================================================
#  CN Copy Platform - One-click dev launcher (Linux/macOS)
#  Usage:  bash scripts/start.sh
#  First run auto-inits .env, installs deps, migrates DB.
#  Ctrl+C to stop all services.
# ============================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; NC='\033[0m'
info()  { echo -e "${GREEN}[START]${NC} $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC} $*"; }
error() { echo -e "${RED}[ERROR]${NC} $*"; exit 1; }

echo ""
echo -e "${GREEN}============================================================${NC}"
echo -e "${GREEN}  CN Copy Platform - Dev Startup${NC}"
echo -e "${GREEN}============================================================${NC}"
echo ""

# ---- 检查 pnpm ----
if ! command -v pnpm >/dev/null 2>&1; then
  error "pnpm not found. Install it with: npm install -g pnpm@10"
fi

# ---- 首次运行: 创建 .env ----
if [ ! -f .env ]; then
  info "Creating .env from .env.example..."
  cp .env.example .env
  info "  .env created. Edit it for production before deploying."
fi

# ---- 首次运行: 安装依赖 ----
if [ ! -d node_modules ]; then
  info "Installing dependencies (one-time, may be slow)..."
  pnpm install
fi

# ---- 检查当前 Node 版本对应的 SQLite 原生模块 ----
node scripts/ensure-native.mjs

# ---- 首次运行: 数据库迁移 + seed ----
if [ ! -f data/cncopy.db ]; then
  info "First run — initializing database..."
  pnpm --filter @cncopy/db migrate
  info "  Seeding demo data..."
  pnpm --filter @cncopy/db seed
  info "  Database ready."
fi

# ---- 构建 Go 网关(每次都重新编译;Go 增量缓存下通常 1-2 秒) ----
GATEWAY_BUILT=false
if command -v go >/dev/null 2>&1; then
  info "Building Go download gateway..."
  (cd apps/download-gateway && mkdir -p bin && go build -o bin/gateway ./cmd/gateway) && GATEWAY_BUILT=true
else
  warn "Go not found — download-gateway will not be available."
  warn "  Install Go 1.26.x from https://go.dev/dl/"
fi

# ---- 清理端口占用 ----
info "Checking ports..."
for port in 3000 3001 8080; do
  if command -v lsof >/dev/null 2>&1; then
    PID=$(lsof -ti :$port 2>/dev/null || true)
    if [ -n "$PID" ]; then
      warn "  Port $port occupied by PID $PID, killing..."
      kill -9 "$PID" 2>/dev/null || true
    fi
  fi
done

# ---- 启动服务 ----
echo ""
info "Launching services..."

# 清理函数
cleanup() {
  echo ""
  info "Shutting down..."
  kill "$TURBO_PID" 2>/dev/null || true
  if [ "$GATEWAY_BUILT" = true ]; then
    kill "$GW_PID" 2>/dev/null || true
  fi
  wait 2>/dev/null
  info "All services stopped."
}
trap cleanup EXIT INT TERM

# 启动 Turbo (web + admin)
pnpm dev &
TURBO_PID=$!

# 启动 Go 网关
if [ "$GATEWAY_BUILT" = true ]; then
  # 设置网关所需环境变量
  export GATEWAY_PORT="${GATEWAY_PORT:-8080}"
  export GATEWAY_DATABASE_URL="${GATEWAY_DATABASE_URL:-file:./data/cncopy.db}"
TICKET_SIGNING_SECRET_FROM_ENV="$(awk -F= '/^[[:space:]]*TICKET_SIGNING_SECRET[[:space:]]*=/{sub(/[[:space:]]*#.*/,"",$2); gsub(/[[:space:]]/,"",$2); print $2; exit}' .env)"
export TICKET_SIGNING_SECRET="${TICKET_SIGNING_SECRET_FROM_ENV:-${TICKET_SIGNING_SECRET:-}}"
  export CACHE_ROOT="${CACHE_ROOT:-/tmp/gateway-cache}"
  export CACHE_META_DB="${CACHE_META_DB:-/tmp/gateway-cache/cache.db}"
  export TRUSTED_GITHUB_HOSTS="${TRUSTED_GITHUB_HOSTS:-github.com,objects.githubusercontent.com,codeload.github.com,release-assets.githubusercontent.com}"
  # 本地开发：放行 loopback/私有 IP/localhost 的下载 Host 校验（生产请勿开启）
  export GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS="${GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS:-true}"
  
  mkdir -p "$CACHE_ROOT"
  ./apps/download-gateway/bin/gateway &
  GW_PID=$!
fi

echo ""
echo -e "${GREEN}============================================================${NC}"
echo -e "${GREEN}  Services starting...${NC}"
echo -e "${GREEN}============================================================${NC}"
echo ""
echo "  Web:     http://localhost:3000"
echo "  Admin:   http://localhost:3001/login"
if [ "$GATEWAY_BUILT" = true ]; then
  echo "  Gateway: http://localhost:8080/healthz"
fi
echo ""
echo "  Press Ctrl+C to stop all services."
echo ""

# 等待任意子进程退出
wait
