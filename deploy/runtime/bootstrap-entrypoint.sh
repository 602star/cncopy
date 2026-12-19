#!/bin/sh
# 通用容器引导启动器（admin / web / gateway 共用）
#
# 职责：
# 1. 若未挂载 APP_RUNTIME_DIR，直接从镜像内置 /app/bootstrap 启动（独立镜像模式）。
# 2. 若挂载了持久化 APP_RUNTIME_DIR（如 /app/runtime）：
#    - 首次安装或镜像版本、提交变更时，admin 原子切换完整三服务快照；
#    - 每次启动从 /app/runtime/current/<service> 运行，确保容器重建后仍保留 Web 安装的版本；
#    - admin 启动前自动执行 run-migrate.mjs；
#    - admin 具备启动失败自动回滚保护：若新版本 30 秒内连续崩溃 >= 3 次，自动切回 previous；
#    - 所有容器监听 update-state.json 中的 generation 变化，检测到新版切换后优雅退出，由 Docker restart 拉起新版。

set -eu

SERVICE="${1:-}"
if [ -z "$SERVICE" ]; then
  echo "[entrypoint] Usage: bootstrap-entrypoint.sh <admin|web|gateway>" >&2
  exit 1
fi

RUNTIME_DIR="${APP_RUNTIME_DIR:-}"
BOOTSTRAP_DIR="/app/bootstrap"
export APP_VERSION="${APP_VERSION:-$(cat /app/build-version)}"
export APP_COMMIT="${APP_COMMIT:-$(cat /app/build-commit)}"
# Local edits can change the image without changing HEAD.
export CNCOPY_IMAGE_ID="$APP_VERSION:$APP_COMMIT"
if [ "${CNCOPY_LOCAL_BUILD:-}" = 1 ]; then
  export CNCOPY_IMAGE_ID="$CNCOPY_IMAGE_ID:$(cat /app/build-commit)"
fi

read_generation() {
  state_file="$1/update-state.json"
  if [ -f "$state_file" ]; then
    # 提取 "generation": <num>（不依赖 jq，兼容 alpine/busybox）
    sed -n 's/.*"generation"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$state_file" | head -n 1
  else
    echo "0"
  fi
}

ensure_app_secret() {
  if [ "$SERVICE" != "admin" ]; then
    return 0
  fi
  if [ -n "${APP_SECRET:-}" ]; then
    return 0
  fi
  target="${APP_SECRET_FILE:-}"
  if [ -z "$target" ] && [ -n "$RUNTIME_DIR" ]; then
    target="$RUNTIME_DIR/.app-secret"
  fi
  if [ -z "$target" ]; then
    return 0
  fi
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const crypto = require("node:crypto");
    const target = process.argv[1];
    try {
      if (fs.readFileSync(target, "utf8").trim()) process.exit(0);
    } catch {}
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const secret = crypto.randomBytes(32).toString("hex");
    try {
      fs.writeFileSync(target, secret + "\n", { flag: "wx", mode: 0o600 });
    } catch (e) {
      if (e && e.code !== "EEXIST") throw e;
    }
  ' "$target"
}

ensure_app_dirs() {
  if [ "$SERVICE" = "admin" ]; then
    for d in "${RUNTIME_DIR:-}" "${UPLOAD_ROOT:-}" "${APP_CONTENT_DIR:-}" "${CONTENT_SITES_DIR:-}" "${FULL_BACKUP_DIR:-}" "${AUDIT_ARCHIVE_DIR:-}"; do
      if [ -n "$d" ]; then
        mkdir -p "$d"
      fi
    done
    if [ -n "${RELEASE_TOKEN_FILE:-}" ]; then
      mkdir -p "$(dirname "$RELEASE_TOKEN_FILE")"
    fi
  elif [ "$SERVICE" = "gateway" ] && [ -n "${CACHE_ROOT:-}" ]; then
    mkdir -p "$CACHE_ROOT"
  fi
}

ensure_app_dirs

# 模式 A：未启用持久化 runtime 卷，直接从镜像内置目录启动
if [ -z "$RUNTIME_DIR" ] || [ ! -d "$RUNTIME_DIR" ]; then
  case "$SERVICE" in
    admin)
      ensure_app_secret
      cd "$BOOTSTRAP_DIR/admin"
      node apps/admin/run-migrate.mjs
      exec node apps/admin/server.js
      ;;
    web)
      cd "$BOOTSTRAP_DIR/web"
      exec node apps/web/server.js
      ;;
    gateway)
      exec "$BOOTSTRAP_DIR/gateway/gateway"
      ;;
    *)
      echo "[entrypoint] Unknown service: $SERVICE" >&2
      exit 1
      ;;
  esac
fi

# 模式 B：持久化 runtime 卷模式
CURRENT_LINK="$RUNTIME_DIR/current"
PREVIOUS_LINK="$RUNTIME_DIR/previous"

if [ "$SERVICE" = "admin" ]; then
  node /app/init-runtime.mjs
fi

# 不允许混用旧镜像、缺失的服务或不同版本的 bootstrap。
if [ "$(cat "$RUNTIME_DIR/image-id" 2>/dev/null || true)" != "$CNCOPY_IMAGE_ID" ]; then
  echo "[entrypoint] Image mismatch, recreate admin, web and gateway with the same tag" >&2
  exit 1
fi
START_GEN="$(read_generation "$RUNTIME_DIR")"
# Pin the actual launch directory. Never infer a running process's version from a moving symlink.
RELEASE="$(readlink -f "$CURRENT_LINK")"
export CNCOPY_RELEASE_DIR="$RELEASE"
RUN_DIR="$RELEASE/$SERVICE"
IDENTITY="$START_GEN ${RELEASE##*/} $(sha256sum "$RELEASE/meta.json" | cut -d' ' -f1)"
GATE="$RUNTIME_DIR/boot-ready"
RECEIPT="/data/.cncopy-boot-$SERVICE"
export CNCOPY_RUNTIME_CONTROL=/app/runtime_control.py
if [ "$SERVICE" = admin ]; then
  python3 "$CNCOPY_RUNTIME_CONTROL" prepare
else
  while [ "$(cat "$GATE" 2>/dev/null || true)" != "$IDENTITY" ]; do
    [ "$(read_generation "$RUNTIME_DIR")" = "$START_GEN" ] || exit 1
    sleep 1
  done
fi
exec 9>>/data/.cncopy-runtime.lock
flock -s 9
[ "$(read_generation "$RUNTIME_DIR")" = "$START_GEN" ] && [ "$(readlink -f "$CURRENT_LINK")" = "$RELEASE" ] || exit 1
START_TS="$(date +%s)"

echo "[entrypoint] Starting $SERVICE from $RUN_DIR (generation=${START_GEN:-0})"

STOP_REQUESTED=0

# admin 崩溃循环自动回滚保护（仅在有 pendingVersion 且 30 秒内异常退出时触发；
# 同时覆盖迁移失败与主进程异常退出两种路径；若 generation 已变化则为计划重启，不计崩溃）
maybe_auto_rollback() {
  local exit_code="$1"
  local now_gen
  now_gen="$(read_generation "$RUNTIME_DIR")"
  if [ -n "$now_gen" ] && [ "$now_gen" != "$START_GEN" ]; then
    return 0
  fi
  if [ "$SERVICE" = "admin" ] && [ "$STOP_REQUESTED" = "0" ] && [ "$exit_code" -ne 0 ] && [ -e "$PREVIOUS_LINK" ]; then
    local elapsed=$(( $(date +%s) - START_TS ))
    if [ "$elapsed" -lt 30 ] && [ -f "$RUNTIME_DIR/update-state.json" ]; then
      python3 "$CNCOPY_RUNTIME_CONTROL" crash "$START_GEN" || true
    fi
  fi
}

if [ "$SERVICE" = "admin" ]; then
  ensure_app_secret
  set +e
  (cd "$RUN_DIR" && node apps/admin/run-migrate.mjs)
  MIGRATE_EXIT=$?
  set -e
  if [ "$MIGRATE_EXIT" -ne 0 ]; then
    echo "[entrypoint] admin migration failed with exit code $MIGRATE_EXIT" >&2
    maybe_auto_rollback "$MIGRATE_EXIT"
    exit "$MIGRATE_EXIT"
  fi
  echo "$IDENTITY" > "$GATE.tmp"
  mv "$GATE.tmp" "$GATE"
fi

CHILD_PID=""

forward_term() {
  STOP_REQUESTED=1
  if [ -n "$CHILD_PID" ]; then
    kill -TERM "$CHILD_PID" 2>/dev/null || true
  fi
}
trap forward_term TERM INT

case "$SERVICE" in
  admin)
    (cd "$RUN_DIR" && exec node apps/admin/server.js) &
    CHILD_PID=$!
    ;;
  web)
    (cd "$RUN_DIR" && exec node apps/web/server.js) &
    CHILD_PID=$!
    ;;
  gateway)
    "$RUN_DIR/gateway" &
    CHILD_PID=$!
    ;;
esac

echo "$IDENTITY" > "$RECEIPT.tmp"
mv "$RECEIPT.tmp" "$RECEIPT"

# 后台监听 update-state.json 的 generation 变化，触发全服务同步优雅重启
(
  while kill -0 "$CHILD_PID" 2>/dev/null; do
    sleep 3
    NOW_GEN="$(read_generation "$RUNTIME_DIR")"
    if [ -n "$NOW_GEN" ] && [ "$NOW_GEN" != "$START_GEN" ]; then
      echo "[entrypoint] Detected runtime generation change ($START_GEN -> $NOW_GEN), restarting $SERVICE..."
      kill -TERM "$CHILD_PID" 2>/dev/null || true
      exit 0
    fi
  done
) &
WATCHER_PID=$!

# Admin verifies live readiness and the pinned launch identity of each required service.
CONFIRMER_PID=""
if [ "$SERVICE" = "admin" ]; then
  python3 "$CNCOPY_RUNTIME_CONTROL" confirm "$START_GEN" &
  CONFIRMER_PID=$!
fi

set +e
wait "$CHILD_PID"
EXIT_CODE=$?
set -e

rm -f "$RECEIPT"
kill "$WATCHER_PID" 2>/dev/null || true
if [ -n "$CONFIRMER_PID" ]; then
  kill "$CONFIRMER_PID" 2>/dev/null || true
fi

maybe_auto_rollback "$EXIT_CODE"

exit "$EXIT_CODE"
