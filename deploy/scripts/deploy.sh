#!/usr/bin/env bash
# ============================================================
#  CN Copy Platform - One-click deploy (Linux production)
#  Usage:  bash deploy/scripts/deploy.sh [OPTIONS]
#
#  Options:
#    --mode core      仅部署 web + admin（不含下载网关）
#    --mode gateway   仅部署下载网关（独立节点）
#    --mode full      完整部署（默认）
#    --skip-build     跳过构建
#    --skip-migrate   跳过数据库迁移
#    --skip-seed      跳过 seed 数据
#    --services       安装 systemd 服务
#    --nginx          生成 nginx 配置
#
#  多网关部署:
#    主节点:  bash deploy/scripts/deploy.sh --mode core
#    网关节点: bash deploy/scripts/deploy-gateway.sh --target user@dl-host
# ============================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

# ---- 颜色输出 ----
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
info()  { echo -e "${GREEN}[DEPLOY]${NC} $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC} $*"; }
error() { echo -e "${RED}[ERROR]${NC} $*"; exit 1; }

# ---- 解析参数 ----
SKIP_BUILD=false; SKIP_MIGRATE=false; SKIP_SEED=false
INSTALL_SERVICES=false; GEN_NGINX=false
DEPLOY_MODE="full"
PASSTHROUGH_ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --mode)
      [ $# -ge 2 ] || error "Missing value for --mode"
      DEPLOY_MODE="$2"
      shift 2
      ;;
    --mode=*)       DEPLOY_MODE="${1#*=}"; shift ;;
    --skip-build)   SKIP_BUILD=true; shift ;;
    --skip-migrate) SKIP_MIGRATE=true; shift ;;
    --skip-seed)    SKIP_SEED=true; shift ;;
    --services)     INSTALL_SERVICES=true; shift ;;
    --nginx)        GEN_NGINX=true; shift ;;
    *)
      if [ "$DEPLOY_MODE" = "gateway" ]; then
        PASSTHROUGH_ARGS+=("$1")
        shift
      else
        error "Unknown option: $1"
      fi
      ;;
  esac
done

# --mode gateway: delegate to standalone gateway deployer
if [ "$DEPLOY_MODE" = "gateway" ]; then
  info "Deploy mode: gateway-only → delegating to deploy-gateway.sh"
  exec bash "$REPO_ROOT/deploy/scripts/deploy-gateway.sh" "${PASSTHROUGH_ARGS[@]}"
fi

BUILD_GATEWAY=true
if [ "$DEPLOY_MODE" = "core" ]; then
  BUILD_GATEWAY=false
  info "Deploy mode: core (web + admin only, no gateway)"
fi

# ---- 环境检查 ----
info "Checking environment..."

command -v node >/dev/null 2>&1  || error "Node.js not found. Install Node.js 24 LTS."
command -v pnpm >/dev/null 2>&1  || error "pnpm not found. Run: npm install -g pnpm@10"
command -v go   >/dev/null 2>&1  || warn "Go not found — download-gateway will not be built."

NODE_VER=$(node -v | sed 's/v//')
info "Node.js: v${NODE_VER}"

# ---- 准备 .env ----
if [ ! -f .env ]; then
  info "Creating .env from .env.example..."
  cp .env.example .env
  warn "Please edit .env with your production values before proceeding!"
  warn "At minimum set: SESSION_SECRET, ADMIN_PASSWORD, TICKET_SIGNING_SECRET"
  read -rp "Continue after editing .env? [y/N] " yn
  if [ "${yn,,}" != "y" ]; then
    info "Exiting. Run again after editing .env."
    exit 0
  fi
fi

# ---- 安装依赖 ----
if [ ! -d node_modules ]; then
  info "Installing dependencies (pnpm install)..."
  pnpm install --frozen-lockfile
else
  info "node_modules exists, skipping install."
fi

# ---- 构建 ----
if [ "$SKIP_BUILD" = false ]; then
  info "Building all packages (turbo build)..."
  pnpm build
fi

# ---- 构建 Go 网关 ----
if [ "$BUILD_GATEWAY" = true ] && command -v go >/dev/null 2>&1; then
  info "Building Go download gateway..."
  (cd apps/download-gateway && mkdir -p bin && CGO_ENABLED=0 go build -trimpath -o bin/gateway ./cmd/gateway)
  info "Gateway binary: apps/download-gateway/bin/gateway"
elif [ "$BUILD_GATEWAY" = true ]; then
  warn "Go not found — download-gateway will not be built."
  warn "To deploy gateway separately: bash deploy/scripts/deploy-gateway.sh"
fi

# ---- 数据库迁移 ----
if [ "$SKIP_MIGRATE" = false ]; then
  info "Running database migration..."
  pnpm --filter @cncopy/db migrate
fi

# ---- Seed 数据 ----
if [ "$SKIP_SEED" = false ]; then
  if [ ! -f data/cncopy.db ]; then
    error "Database not found after migration. Check DATABASE_URL."
  fi
  # 检查是否已有数据
  SEEDED=$(node -e "
    const Database = require('better-sqlite3');
    const db = new Database('data/cncopy.db', { readonly: true });
    const row = db.prepare('SELECT COUNT(*) as c FROM projects').get();
    console.log(row.c);
    db.close();
  " 2>/dev/null || echo "0")
  if [ "${SEEDED:-0}" -eq 0 ]; then
    info "Seeding demo data..."
    pnpm --filter @cncopy/db seed
  else
    info "Database already has data (${SEEDED} projects), skipping seed."
  fi
fi

# ---- 安装 systemd 服务 ----
if [ "$INSTALL_SERVICES" = true ]; then
  info "Installing systemd services..."
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  
  # 替换模板中的路径（含 migrate / 维护 / 同步，与 deploy/systemd/README.md 手动安装章节保持一致）
  for svc in cncopy-migrate cncopy-web cncopy-admin cncopy-gateway cncopy-maintenance cncopy-full-backup cncopy-quota-recovery cncopy-github-sync; do
    if [ -f "$REPO_ROOT/deploy/systemd/${svc}.service" ]; then
      sed "s|REPO_ROOT_PLACEHOLDER|$REPO_ROOT|g" \
        "$REPO_ROOT/deploy/systemd/${svc}.service" \
        > "/etc/systemd/system/${svc}.service"
      info "  Installed: /etc/systemd/system/${svc}.service"
    fi
  done

  # 安装 timer 单元（维护 + GitHub 同步，oneshot 由 timer 周期触发）
  for t in cncopy-maintenance cncopy-full-backup cncopy-quota-recovery cncopy-github-sync; do
    if [ -f "$REPO_ROOT/deploy/systemd/${t}.timer" ]; then
      sed "s|REPO_ROOT_PLACEHOLDER|$REPO_ROOT|g" \
        "$REPO_ROOT/deploy/systemd/${t}.timer" \
        > "/etc/systemd/system/${t}.timer"
      info "  Installed: /etc/systemd/system/${t}.timer"
    fi
  done

  systemctl daemon-reload
  info "Run: systemctl enable --now cncopy-web cncopy-admin cncopy-gateway"
  info "Run: systemctl enable --now cncopy-maintenance.timer cncopy-full-backup.timer cncopy-quota-recovery.timer cncopy-github-sync.timer"
fi

# ---- 生成 nginx 配置 ----
if [ "$GEN_NGINX" = true ]; then
  if [ -f deploy/scripts/generate-nginx-config.sh ]; then
    info "Generating nginx configuration..."
    bash deploy/scripts/generate-nginx-config.sh
    info "nginx config generated in deploy/nginx/generated/"
  else
    warn "generate-nginx-config.sh not found."
  fi
fi

# ---- 完成 ----
echo ""
echo -e "${GREEN}============================================================${NC}"
echo -e "${GREEN}  Deployment complete!${NC}"
echo -e "${GREEN}============================================================${NC}"
echo ""
echo "  Start services:"
echo "    bash deploy/scripts/start-services.sh"
echo ""
echo "  Or with systemd:"
echo "    systemctl start cncopy-web cncopy-admin cncopy-gateway"
echo "    systemctl enable --now cncopy-maintenance.timer cncopy-full-backup.timer cncopy-quota-recovery.timer cncopy-github-sync.timer"
echo ""
echo "  Web:    http://localhost:3000"
echo "  Admin:  http://localhost:3001/admin/login"
echo "  Gateway: http://localhost:8080/healthz"
echo ""