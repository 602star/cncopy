#!/usr/bin/env bash
set -euo pipefail

# E2E 本地引导脚本:准备独立数据库 → migrate + seed → build → 拉起 web/admin → 跑 Playwright → 清理。
#
# 用法:
#   bash scripts/e2e.sh                # 完整流程(首次需要 pnpm e2e:install 安装浏览器)
#   bash scripts/e2e.sh --no-build     # 跳过 build(复用已有 .next)
#
# 与 CI(yaml 内联步骤)一致,本地无需手工起服务。

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

E2E_DIR="$REPO_ROOT/.e2e-data"
export DATABASE_URL="file:./.e2e-data/cncopy.db"
export GATEWAY_INTERNAL_TOKEN="e2e-gw-$(node -p 'crypto.randomUUID()')"
export ALERTMANAGER_WEBHOOK_TOKEN="e2e-am-$(node -p 'crypto.randomUUID()')"
# 非 root CI runner 无权在 /var/cache 创建目录，缓存和测试库使用同一隔离目录。
export CACHE_ROOT="$E2E_DIR/gateway-cache"
export CACHE_META_DB="$CACHE_ROOT/cache.db"
export CACHE_PREWARM_ENABLED=false
export ADMIN_PASSWORD="e2e-admin-password"
export SESSION_SECRET="e2e-session-secret-0123456789abcdef"
export REDEEM_CODE_PEPPER="e2e-redeem-pepper-0123456789abcdef"
export TICKET_SIGNING_SECRET="e2e-ticket-secret-0123456789abcdef"
export E2E_WEB_BASE_URL="http://127.0.0.1:3000"
export E2E_ADMIN_BASE_URL="http://127.0.0.1:3001"
export E2E_GATEWAY_BASE_URL="http://127.0.0.1:8080"
# 手动上传资产的本地磁盘目录（admin 写、gateway 读，须共享同一绝对路径）。
export UPLOAD_ROOT="$E2E_DIR/uploads"
# 下载网关：控制库只读；本地联调放宽回源 host 校验、关闭跨机自上报。
export GATEWAY_DATABASE_URL="file:./.e2e-data/cncopy.db"
export GATEWAY_PORT="8080"
export GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS="true"
export NODE_SELF_REPORT="false"
export NODE_ENV="test"

DO_BUILD=true
PW_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --no-build) DO_BUILD=false ;;
    *) PW_ARGS+=("$arg") ;;
  esac
done

WEB_PID=""
ADMIN_PID=""
GATEWAY_PID=""

cleanup() {
  echo "[e2e] stopping services"
  [ -n "$WEB_PID" ] && kill "$WEB_PID" 2>/dev/null || true
  [ -n "$ADMIN_PID" ] && kill "$ADMIN_PID" 2>/dev/null || true
  [ -n "$GATEWAY_PID" ] && kill "$GATEWAY_PID" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup EXIT

echo "[e2e] preparing database at $E2E_DIR"
mkdir -p "$E2E_DIR"
rm -f "$E2E_DIR/cncopy.db" "$E2E_DIR/cncopy.db-wal" "$E2E_DIR/cncopy.db-shm"

pnpm --filter @cncopy/db migrate
pnpm --filter @cncopy/db seed

if [ "$DO_BUILD" = true ]; then
  echo "[e2e] building apps"
  pnpm --filter @cncopy/web build
  pnpm --filter @cncopy/admin build
  echo "[e2e] building gateway"
  (cd apps/download-gateway && CGO_ENABLED=0 go build -trimpath -ldflags="$(node ../../scripts/version.mjs --go)" -o bin/gateway ./cmd/gateway)
fi

echo "[e2e] starting web + admin"
pnpm --filter @cncopy/web start >/tmp/e2e-web.log 2>&1 &
WEB_PID=$!
pnpm --filter @cncopy/admin start >/tmp/e2e-admin.log 2>&1 &
ADMIN_PID=$!

echo "[e2e] starting gateway"
apps/download-gateway/bin/gateway >/tmp/e2e-gateway.log 2>&1 &
GATEWAY_PID=$!

wait_for() {
  local url="$1" name="$2" tries=0
  until curl -sf "$url" >/dev/null 2>&1; do
    tries=$((tries + 1))
    if [ "$tries" -ge 60 ]; then
      echo "FAIL: $name ($url) not ready"
      if [ "$name" = gateway ]; then tail -n 20 /tmp/e2e-gateway.log >&2; fi
      return 1
    fi
    sleep 1
  done
  echo "[e2e] OK: $name"
}

wait_for "http://127.0.0.1:3000/api/health" "web"
wait_for "http://127.0.0.1:3001/api/health" "admin"
wait_for "http://127.0.0.1:8080/healthz" "gateway"

echo "[e2e] running playwright"
pnpm exec playwright test "${PW_ARGS[@]}"
