#!/bin/sh
# 通用容器引导启动器（admin / web / gateway 共用）
#
# 职责：
# 1. 若未挂载 APP_RUNTIME_DIR，直接从镜像内置 /app/bootstrap 启动（兼容本地开发 compose.yml）。
# 2. 若挂载了持久化 APP_RUNTIME_DIR（如 /app/runtime）：
#    - 首次启动（current 不存在）时，由 admin 自动把 /app/bootstrap 初始化到 releases/v<APP_VERSION> 并建立 current；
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
BOOTSTRAP_VERSION="${APP_VERSION:-0.1.0}"

read_generation() {
  state_file="$1/update-state.json"
  if [ -f "$state_file" ]; then
    # 提取 "generation": <num>（不依赖 jq，兼容 alpine/busybox）
    sed -n 's/.*"generation"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$state_file" | head -n 1
  else
    echo "0"
  fi
}

# 模式 A：未启用持久化 runtime 卷，直接从镜像内置目录启动
if [ -z "$RUNTIME_DIR" ] || [ ! -d "$RUNTIME_DIR" ]; then
  case "$SERVICE" in
    admin)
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
  mkdir -p "$RUNTIME_DIR/releases" "$RUNTIME_DIR/tmp"
  if [ ! -e "$CURRENT_LINK" ]; then
    INIT_DIR="$RUNTIME_DIR/releases/v${BOOTSTRAP_VERSION}"
    echo "[entrypoint] Initializing runtime volume with bootstrap v${BOOTSTRAP_VERSION}..."
    mkdir -p "$INIT_DIR/admin"
    cp -a "$BOOTSTRAP_DIR/admin/." "$INIT_DIR/admin/"
    printf '{"version":"%s","commit":"%s","builtAt":"%s"}\n' \
      "$BOOTSTRAP_VERSION" "${APP_COMMIT:-bootstrap}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      > "$INIT_DIR/meta.json"
    ln -s "releases/v${BOOTSTRAP_VERSION}" "$RUNTIME_DIR/current.init.$$"
    mv -Tf "$RUNTIME_DIR/current.init.$$" "$CURRENT_LINK"
  fi
fi

# 确定实际运行目录（若 runtime/current/<service> 存在则优先用它，否则回退镜像 bootstrap）
resolve_service_dir() {
  if [ "$SERVICE" = "gateway" ]; then
    if [ -x "$CURRENT_LINK/gateway/gateway" ]; then
      echo "$CURRENT_LINK/gateway"
    else
      echo "$BOOTSTRAP_DIR/gateway"
    fi
  else
    if [ -f "$CURRENT_LINK/$SERVICE/apps/$SERVICE/server.js" ]; then
      echo "$CURRENT_LINK/$SERVICE"
    else
      echo "$BOOTSTRAP_DIR/$SERVICE"
    fi
  fi
}

RUN_DIR="$(resolve_service_dir)"
START_GEN="$(read_generation "$RUNTIME_DIR")"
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
      node -e '
        const fs = require("node:fs");
        const path = require("node:path");
        const dir = process.argv[1];
        const statePath = path.join(dir, "update-state.json");
        const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
        if (!state.pendingVersion) process.exit(0);
        state.crashCount = (state.crashCount || 0) + 1;
        if (state.crashCount >= 3) {
          const prevTarget = fs.readlinkSync(path.join(dir, "previous"));
          const tmp = path.join(dir, "current.rollback." + process.pid);
          fs.symlinkSync(prevTarget, tmp);
          fs.renameSync(tmp, path.join(dir, "current"));
          state.autoRolledBackFrom = state.pendingVersion;
          state.currentVersion = state.previousVersion || path.basename(prevTarget).replace(/^v/, "");
          state.pendingVersion = undefined;
          state.crashCount = 0;
          state.generation = (state.generation || 0) + 1;
          console.error("[entrypoint] Auto-rolled back from failed v" + state.autoRolledBackFrom + " to " + prevTarget);
        }
        fs.writeFileSync(statePath + ".tmp", JSON.stringify(state, null, 2) + "\n");
        fs.renameSync(statePath + ".tmp", statePath);
      ' "$RUNTIME_DIR" || true
    fi
  fi
}

if [ "$SERVICE" = "admin" ]; then
  set +e
  (cd "$RUN_DIR" && node apps/admin/run-migrate.mjs)
  MIGRATE_EXIT=$?
  set -e
  if [ "$MIGRATE_EXIT" -ne 0 ]; then
    echo "[entrypoint] admin migration failed with exit code $MIGRATE_EXIT" >&2
    maybe_auto_rollback "$MIGRATE_EXIT"
    exit "$MIGRATE_EXIT"
  fi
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

# admin 稳定运行满 35 秒且通过本地健康检查后，清除 pendingVersion 与 crashCount，
# 避免日后正常重启偶发崩溃时误回滚到久远版本。
CONFIRMER_PID=""
if [ "$SERVICE" = "admin" ]; then
  (
    sleep 35
    if ! kill -0 "$CHILD_PID" 2>/dev/null; then
      exit 0
    fi
    NOW_GEN="$(read_generation "$RUNTIME_DIR")"
    if [ -n "$NOW_GEN" ] && [ "$NOW_GEN" != "$START_GEN" ]; then
      exit 0
    fi
    node -e '
      const fs = require("node:fs");
      const path = require("node:path");
      const dir = process.argv[1];
      const port = process.env.PORT || "3001";
      const statePath = path.join(dir, "update-state.json");
      if (!fs.existsSync(statePath)) process.exit(0);
      fetch("http://127.0.0.1:" + port + "/api/health")
        .then((r) => {
          if (!r.ok) process.exit(0);
          const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
          if (!state.pendingVersion && !state.crashCount) process.exit(0);
          delete state.pendingVersion;
          state.crashCount = 0;
          state.lastBootAt = new Date().toISOString();
          fs.writeFileSync(statePath + ".tmp." + process.pid, JSON.stringify(state, null, 2) + "\n");
          fs.renameSync(statePath + ".tmp." + process.pid, statePath);
          console.log("[entrypoint] Confirmed healthy boot for v" + (state.currentVersion || "unknown"));
        })
        .catch(() => {});
    ' "$RUNTIME_DIR" || true
  ) &
  CONFIRMER_PID=$!
fi

set +e
wait "$CHILD_PID"
EXIT_CODE=$?
set -e

kill "$WATCHER_PID" 2>/dev/null || true
if [ -n "$CONFIRMER_PID" ]; then
  kill "$CONFIRMER_PID" 2>/dev/null || true
fi

maybe_auto_rollback "$EXIT_CODE"

exit "$EXIT_CODE"
