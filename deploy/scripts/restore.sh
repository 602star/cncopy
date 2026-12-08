#!/usr/bin/env bash
set -euo pipefail

# 从快照恢复控制库:停止写者 → 还原 DB 文件(清 -wal/-shm)→ 恢复内容 → 重启写者。
#
# 用法:
#   ./restore.sh <snapshot-dir|snapshot.db>
#   或  RESTORE_SNAPSHOT=<snapshot-dir> ./restore.sh
#
# 环境:
#   DATABASE_URL  控制库路径(默认 file:./data/cncopy.db)
# 在检测到 docker 与 compose.yml 时自动 stop/up web admin;否则提示手动停写者。

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export DATABASE_URL="${DATABASE_URL:-file:./data/cncopy.db}"

SNAPSHOT="${1:-${RESTORE_SNAPSHOT:-}}"
if [ -z "$SNAPSHOT" ]; then
  echo "usage: restore.sh <snapshot-dir|snapshot.db>" >&2
  exit 2
fi

SNAPSHOT_DB="$SNAPSHOT"
if [ -d "$SNAPSHOT" ]; then
  SNAPSHOT_DB="$SNAPSHOT/cncopy.db"
fi
if [ ! -f "$SNAPSHOT_DB" ]; then
  echo "[restore] snapshot DB not found: $SNAPSHOT_DB" >&2
  exit 2
fi

# 解析控制库绝对路径(与 packages/db/src/client.ts 的 resolveDbFile 一致)。
resolve_db_path() {
  local s="${DATABASE_URL#file:}"
  case "$s" in
    "")       echo "$REPO_ROOT/data/cncopy.db" ;;
    :memory:) echo "__memory__" ;;
    /*)       echo "$s" ;;
    *)        echo "$REPO_ROOT/$s" ;;
  esac
}
TARGET="$(resolve_db_path)"
if [ "$TARGET" = "__memory__" ]; then
  echo "[restore] in-memory DB cannot be restored from snapshot" >&2
  exit 2
fi

compose_file="${COMPOSE_FILE:-}"
if [ -z "$compose_file" ]; then
  if [ -f "$REPO_ROOT/deploy/docker-compose/compose.prod.yml" ] && docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^cncopy-'; then
    compose_file="$REPO_ROOT/deploy/docker-compose/compose.prod.yml"
  else
    compose_file="$REPO_ROOT/deploy/docker-compose/compose.yml"
  fi
fi
use_compose=0
if command -v docker >/dev/null 2>&1 && [ -f "$compose_file" ]; then
  use_compose=1
fi

STOPPED_SERVICES=()
stop_writers() {
  if [ "$use_compose" -eq 1 ]; then
    echo "[restore] stopping all SQLite writers via $(basename "$compose_file")"
    for svc in web admin gateway maintenance; do
      if (cd "$(dirname "$compose_file")" && docker compose -f "$compose_file" --profile core --profile download ps -q "$svc" 2>/dev/null | grep -q .); then
        STOPPED_SERVICES+=("$svc")
      fi
    done
    (cd "$(dirname "$compose_file")" && docker compose -f "$compose_file" --profile core --profile download stop web admin gateway maintenance) || true
  else
    echo "[restore] WARN: docker unavailable; ensure web/admin/gateway/maintenance are stopped before restoring" >&2
  fi
}

start_writers() {
  if [ "$use_compose" -eq 1 ]; then
    if [ "${#STOPPED_SERVICES[@]}" -gt 0 ]; then
      (cd "$(dirname "$compose_file")" && docker compose -f "$compose_file" --profile core --profile download up -d "${STOPPED_SERVICES[@]}") || true
    else
      (cd "$(dirname "$compose_file")" && docker compose -f "$compose_file" --profile core up -d web admin) || true
    fi
  fi
}

echo "[restore] target: $TARGET"
echo "[restore] snapshot: $SNAPSHOT_DB"
stop_writers

mkdir -p "$(dirname "$TARGET")"
if [ -f "$TARGET" ]; then
  SAFETY_BACKUP="${TARGET}.pre-restore.$(date +%Y%m%d-%H%M%S)"
  echo "[restore] saving pre-restore safety copy: $SAFETY_BACKUP"
  cp "$TARGET" "$SAFETY_BACKUP"
fi

echo "[restore] copying snapshot + clearing WAL/SHM"
cp "$SNAPSHOT_DB" "$TARGET"
rm -f "$TARGET-wal" "$TARGET-shm"

if command -v sqlite3 >/dev/null 2>&1; then
  INTEGRITY="$(sqlite3 "$TARGET" "PRAGMA integrity_check;" 2>/dev/null || echo "failed")"
  if [ "$INTEGRITY" != "ok" ]; then
    echo "[restore] ERROR: integrity_check failed: $INTEGRITY" >&2
    exit 3
  fi
  echo "[restore] sqlite3 integrity_check: ok"
fi

if [ -d "$SNAPSHOT" ] && [ -f "$SNAPSHOT/content-sites.tar.gz" ]; then
  echo "[restore] restoring content/sites"
  tar -xzf "$SNAPSHOT/content-sites.tar.gz" -C "$REPO_ROOT"
fi

start_writers

echo "[restore] done; verify with: curl -s http://localhost:3000/api/health"
