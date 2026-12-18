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
  pnpm install --frozen-lockfile
fi

# ---- 每次启动检查原生模块并迁移，首次建库才写入演示数据 ----
pnpm dev:prepare --seed-if-new

info "Web http://localhost:3000  Admin http://localhost:3001/login  Gateway http://localhost:8080/healthz"
exec node scripts/dev.mjs
