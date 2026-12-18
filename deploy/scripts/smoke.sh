#!/usr/bin/env bash
set -euo pipefail

# M1+M2 migration/集成 smoke test(在已 migrate + seed + build 的仓库根运行)。
# 覆盖:三服务健康检查、Host→site 解析(known/unknown)、后台鉴权与 Project 创建。

BASE="http://localhost"
WEB_PORT=3000
ADMIN_PORT=3001
GATEWAY_PORT=8080

export DATABASE_URL="${DATABASE_URL:-file:./data/cncopy.db}"

# M7 下载网关所需环境变量(与 web 用同一控制库;ticket 密钥仅用于冒烟,不校验真实签发)。
export GATEWAY_DATABASE_URL="${DATABASE_URL:-file:./data/cncopy.db}"
export TICKET_SIGNING_SECRET="smoke-ticket-secret"
export CACHE_ROOT="/tmp/gateway-cache"
export CACHE_META_DB="/tmp/gateway-cache/cache.db"
export ADMIN_USERNAME="${ADMIN_USERNAME:-admin}"
export ADMIN_PASSWORD="${ADMIN_PASSWORD:-smoke-pass}"
export SESSION_SECRET="${SESSION_SECRET:-smoke-secret}"

# 构建 Go gateway 二进制(复用 CI 中已安装的 go)。
(cd apps/download-gateway && go build -ldflags="$(node ../../scripts/version.mjs --go)" -o /tmp/gateway ./cmd/gateway)

pnpm --filter @cncopy/web start >/tmp/web.log 2>&1 &
WEB_PID=$!
pnpm --filter @cncopy/admin start >/tmp/admin.log 2>&1 &
ADMIN_PID=$!
/tmp/gateway >/tmp/gateway.log 2>&1 &
GW_PID=$!

cleanup() {
  kill "$WEB_PID" "$ADMIN_PID" "$GW_PID" 2>/dev/null || true
  rm -f /tmp/cookies.txt
}
trap cleanup EXIT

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
  echo "OK: $name -> $url"
}

expect_code() {
  local url="$1" want="$2" name="$3"
  shift 3
  local code
  code=$(curl -s -o /dev/null -w "%{http_code}" "$@" "$url")
  if [ "$code" != "$want" ]; then
    echo "FAIL: $name expected $want got $code"
    return 1
  fi
  echo "OK: $name -> $code"
}

wait_for "$BASE:$WEB_PORT/api/health" "web-health"
wait_for "$BASE:$ADMIN_PORT/api/health" "admin-health"
wait_for "$BASE:$GATEWAY_PORT/healthz" "gateway-health"

# --- M7 网关:readyz 真实依赖校验 + Prometheus 指标 ---
expect_code "$BASE:$GATEWAY_PORT/readyz" 200 "gateway-readyz"
expect_code "$BASE:$GATEWAY_PORT/metrics" 200 "gateway-metrics"

# --- Host → site 解析(seed 的 PRIMARY host = demo.example.cn) ---
expect_code "$BASE:$WEB_PORT/api/site" 200 "known-host-resolve" -H "Host: demo.example.cn"
expect_code "$BASE:$WEB_PORT/api/site" 404 "unknown-host-no-fallback" -H "Host: unknown.example.com"

# --- 后台鉴权:错误密码 401、正确密码 200、读/写需带会话 ---
login_payload() {
  node -e 'process.stdout.write(JSON.stringify({username:process.env.ADMIN_USERNAME,password:process.env.ADMIN_PASSWORD}))'
}
expect_code "$BASE:$ADMIN_PORT/api/auth/login" 401 "login-wrong-password" \
  -X POST -H 'content-type: application/json' -d "$(ADMIN_PASSWORD=wrong login_payload)"
expect_code "$BASE:$ADMIN_PORT/api/auth/login" 200 "login-correct" \
  -c /tmp/cookies.txt -X POST -H 'content-type: application/json' \
  -d "$(login_payload)"

# 未带会话访问列表应 401(后台不得匿名)。
expect_code "$BASE:$ADMIN_PORT/api/projects" 401 "projects-unauth"

# 带会话:列表 200,创建 Project 201。
expect_code "$BASE:$ADMIN_PORT/api/projects" 200 "projects-list" -b /tmp/cookies.txt
PROJECT_KEY="smoke-$(date +%s)"
expect_code "$BASE:$ADMIN_PORT/api/projects" 201 "project-create" \
  -b /tmp/cookies.txt -X POST -H 'content-type: application/json' \
  -d "{\"name\":\"Smoke Project\",\"key\":\"$PROJECT_KEY\"}"

echo "SMOKE_OK"
