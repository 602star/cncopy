#!/usr/bin/env bash
set -euo pipefail

# 备份控制库(SQLite 在线快照)+ content/sites 中文内容。
# 后台配置(站点/项目/广告/兑换码)存储于控制库内,已由 DB 快照覆盖;
# .env 含 Secret,按 D5 明确不落备份。
#
# 用法:
#   BACKUP_DIR=/path/to/backups ./backup.sh
#   KEEP_DAILY=14 KEEP_WEEKLY=4 ./backup.sh
#
# 环境:
#   DATABASE_URL  控制库路径(默认 file:./data/cncopy.db)
#   BACKUP_DIR    备份输出根目录(默认 <repo>/backups)
#   KEEP_DAILY    保留最近 N 份日快照(默认 14)
#   KEEP_WEEKLY   额外保留最近 N 个自然周各一份(默认 4)

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
export DATABASE_URL="${DATABASE_URL:-file:./data/cncopy.db}"

BACKUP_DIR="${BACKUP_DIR:-$REPO_ROOT/backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
SNAP="$BACKUP_DIR/$STAMP"
mkdir -p "$SNAP"

echo "[backup] snapshot control DB -> $SNAP/cncopy.db"
(cd "$REPO_ROOT/packages/db" && pnpm exec tsx src/backup-cli.ts "$SNAP/cncopy.db")

# 校验快照确实落盘:tsx 即便入口写错(无副作用)也返回 0,必须显式校验产物。
if [ ! -f "$SNAP/cncopy.db" ]; then
  echo "[backup] ERROR: control DB snapshot not created at $SNAP/cncopy.db" >&2
  exit 1
fi

if [ -d "$REPO_ROOT/content/sites" ]; then
  echo "[backup] archiving content/sites"
  tar -czf "$SNAP/content-sites.tar.gz" -C "$REPO_ROOT" content/sites
fi

prune_backups() {
  local keep_daily="${KEEP_DAILY:-14}"
  local keep_weekly="${KEEP_WEEKLY:-4}"
  local dirs=()
  while IFS= read -r d; do dirs+=("$d"); done < <(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d 2>/dev/null | sort -r)

  local daily=0 weekly=0
  local -a seen_weeks=()
  for d in "${dirs[@]}"; do
    local base
    base="$(basename "$d")"
    local keep_this=0

    # 日快照:保留最近 keep_daily 份。
    if [ "$daily" -lt "$keep_daily" ]; then
      keep_this=1
      daily=$((daily + 1))
    fi

    # 周快照:保留每周最新一份,最多 keep_weekly 周(目录名按时间倒序,首次遇到即该周最新)。
    local week
    week="$(date -d "${base:0:8}" '+%G-W%V' 2>/dev/null || true)"
    if [ -n "$week" ]; then
      local found=0 w
      for w in "${seen_weeks[@]}"; do
        if [ "$w" = "$week" ]; then found=1; break; fi
      done
      if [ "$found" -eq 0 ] && [ "$weekly" -lt "$keep_weekly" ]; then
        keep_this=1
        seen_weeks+=("$week")
        weekly=$((weekly + 1))
      fi
    fi

    if [ "$keep_this" -eq 0 ]; then
      echo "[backup] prune $d"
      rm -rf "$d"
    fi
  done
}

prune_backups

echo "[backup] done: $SNAP"
