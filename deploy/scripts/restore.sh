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

compose_file="$REPO_ROOT/deploy/docker-compose/compose.yml"
use_compose=0
if command -v docker >/dev/null 2>&1 && [ -f "$compose_file" ]; then
  use_compose=1
fi

stop_writers() {
  if [ "$use_compose" -eq 1 ]; then
    (cd "$(dirname "$compose_file")" && docker compose stop web admin) || true
  else
    echo "[restore] WARN: docker unavailable; ensure web/admin are stopped before restoring" >&2
  fi
}

start_writers() {
  if [ "$use_compose" -eq 1 ]; then
    (cd "$(dirname "$compose_file")" && docker compose up -d web admin) || true
  fi
}

echo "[restore] target: $TARGET"
echo "[restore] snapshot: $SNAPSHOT_DB"
stop_writers

echo "[restore] copying snapshot + clearing WAL/SHM"
mkdir -p "$(dirname "$TARGET")"
cp "$SNAPSHOT_DB" "$TARGET"
rm -f "$TARGET-wal" "$TARGET-shm"

if [ -d "$SNAPSHOT" ] && [ -f "$SNAPSHOT/content-sites.tar.gz" ]; then
  echo "[restore] restoring content/sites"
  tar -xzf "$SNAPSHOT/content-sites.tar.gz" -C "$REPO_ROOT"
fi

start_writers

echo "[restore] done; verify with: curl -s http://localhost:3000/api/health"
