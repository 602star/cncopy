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
export ADMIN_PASSWORD="e2e-admin-password"
export SESSION_SECRET="e2e-session-secret-0123456789abcdef"
export REDEEM_CODE_PEPPER="e2e-redeem-pepper-0123456789abcdef"
export TICKET_SIGNING_SECRET="e2e-ticket-secret-0123456789abcdef"
export E2E_WEB_BASE_URL="http://127.0.0.1:3000"
export E2E_ADMIN_BASE_URL="http://127.0.0.1:3001"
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

cleanup() {
  echo "[e2e] stopping services"
  [ -n "$WEB_PID" ] && kill "$WEB_PID" 2>/dev/null || true
  [ -n "$ADMIN_PID" ] && kill "$ADMIN_PID" 2>/dev/null || true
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
fi

echo "[e2e] starting web + admin"
pnpm --filter @cncopy/web start >/tmp/e2e-web.log 2>&1 &
WEB_PID=$!
pnpm --filter @cncopy/admin start >/tmp/e2e-admin.log 2>&1 &
ADMIN_PID=$!

wait_for() {
  local url="$1" name="$2" tries=0
  until curl -sf "$url" >/dev/null 2>&1; do
    tries=$((tries + 1))
    if [ "$tries" -ge 60 ]; then
      echo "FAIL: $name ($url) not ready"
      return 1
    fi
    sleep 1
  done
  echo "[e2e] OK: $name"
}

wait_for "http://127.0.0.1:3000/api/health" "web"
wait_for "http://127.0.0.1:3001/api/health" "admin"

echo "[e2e] running playwright"
pnpm exec playwright test "${PW_ARGS[@]}"
