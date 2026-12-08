#!/usr/bin/env bash
# CnCopy 宿主机独立探活与告警脚本（零新增监控容器）
#
# 用途：在应用进程崩溃、容器 OOM 或宿主机磁盘满时，不依赖应用容器自身独立发送 Bark 通知，
# 并在恢复后自动发送恢复通知。可挂载到 systemd timer 或 1Panel 计划任务（每分钟一次）。
#
# 环境变量（建议写入 /etc/cncopy/host-healthcheck.env，chmod 600）：
#   BARK_SERVER_URL      - 默认 https://api.day.app（不含末尾斜杠）
#   BARK_DEVICE_KEY      - Bark 推送 Key（仅走 JSON POST body，不写入 URL 或日志）
#   ADMIN_HEALTH_URL     - 默认 http://127.0.0.1:3001/api/health
#   WEB_HEALTH_URL       - 默认 http://127.0.0.1:3000/api/health
#   CONTAINERS           - 空格分隔的容器名，默认 "cncopy-admin cncopy-web"
#   DISK_PATH            - 检查磁盘的路径，默认 "/"
#   DISK_MAX_PERCENT     - 磁盘使用率告警阈值，默认 85
#   COOLDOWN_SECONDS     - 重复告警冷却秒数，默认 1800（30 分钟）

set -euo pipefail

BARK_SERVER_URL="${BARK_SERVER_URL:-https://api.day.app}"
BARK_DEVICE_KEY="${BARK_DEVICE_KEY:-}"
ADMIN_HEALTH_URL="${ADMIN_HEALTH_URL:-http://127.0.0.1:3001/api/health}"
WEB_HEALTH_URL="${WEB_HEALTH_URL:-http://127.0.0.1:3000/api/health}"
CONTAINERS="${CONTAINERS:-cncopy-admin cncopy-web}"
DISK_PATH="${DISK_PATH:-/}"
DISK_MAX_PERCENT="${DISK_MAX_PERCENT:-85}"
COOLDOWN_SECONDS="${COOLDOWN_SECONDS:-1800}"
STATE_FILE="${STATE_FILE:-/var/tmp/cncopy-host-health.state}"

ISSUES=()

# 1. 检查 Docker 与关键容器状态 / OOM
if ! docker info >/dev/null 2>&1; then
  ISSUES+=("Docker daemon 不可达")
else
  for c in $CONTAINERS; do
    if ! docker inspect "$c" >/dev/null 2>&1; then
      ISSUES+=("容器 ${c} 不存在")
      continue
    fi
    STATUS="$(docker inspect --format '{{.State.Status}}' "$c" 2>/dev/null || echo unknown)"
    OOM="$(docker inspect --format '{{.State.OOMKilled}}' "$c" 2>/dev/null || echo false)"
    HEALTH="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$c" 2>/dev/null || echo none)"
    if [ "$STATUS" != "running" ]; then
      ISSUES+=("容器 ${c} 状态异常: ${STATUS}")
    fi
    if [ "$OOM" = "true" ]; then
      ISSUES+=("容器 ${c} 发生 OOMKilled")
    fi
    if [ "$HEALTH" = "unhealthy" ]; then
      ISSUES+=("容器 ${c} 健康检查 unhealthy")
    fi
  done
fi

# 2. 从容器外探测 HTTP 健康接口
if ! curl -fsS --max-time 5 "$ADMIN_HEALTH_URL" >/dev/null 2>&1; then
  ISSUES+=("Admin 健康探针失败 (${ADMIN_HEALTH_URL})")
fi
if ! curl -fsS --max-time 5 "$WEB_HEALTH_URL" >/dev/null 2>&1; then
  ISSUES+=("Web 健康探针失败 (${WEB_HEALTH_URL})")
fi

# 3. 宿主机磁盘水位检查
DISK_USED_PCT="$(df -P "$DISK_PATH" | awk 'NR==2 {gsub("%",""); print $5}')"
if [ -n "$DISK_USED_PCT" ] && [ "$DISK_USED_PCT" -ge "$DISK_MAX_PERCENT" ]; then
  ISSUES+=("宿主机磁盘 ${DISK_PATH} 使用率 ${DISK_USED_PCT}% >= ${DISK_MAX_PERCENT}%")
fi

send_bark() {
  title="$1"
  body="$2"
  [ -n "$BARK_DEVICE_KEY" ] || return 0
  # 通过 JSON POST /push 发送，device_key 不进入 URL
  payload="$(python3 -c 'import json,sys; print(json.dumps({"device_key":sys.argv[1],"title":sys.argv[2],"body":sys.argv[3],"group":"cncopy-host"}))' "$BARK_DEVICE_KEY" "$title" "$body" 2>/dev/null || true)"
  if [ -z "$payload" ]; then
    return 0
  fi
  curl -fsS --max-time 10 -X POST "${BARK_SERVER_URL%/}/push" \
    -H 'Content-Type: application/json' \
    -d "$payload" >/dev/null 2>&1 || true
}

NOW="$(date +%s)"
PREV_STATUS="ok"
PREV_SENT=0
if [ -f "$STATE_FILE" ]; then
  # shellcheck disable=SC1090
  source "$STATE_FILE" || true
fi

if [ "${#ISSUES[@]}" -eq 0 ]; then
  if [ "$PREV_STATUS" = "firing" ]; then
    send_bark "[恢复] CnCopy 宿主机探活恢复正常" "所有容器、HTTP 探针及磁盘水位均已恢复正常（$(hostname)）。"
  fi
  printf 'PREV_STATUS=ok\nPREV_SENT=%s\n' "$PREV_SENT" > "$STATE_FILE"
  exit 0
fi

BODY="$(printf '• %s\n' "${ISSUES[@]}")"
ELAPSED=$(( NOW - PREV_SENT ))
if [ "$PREV_STATUS" != "firing" ] || [ "$ELAPSED" -ge "$COOLDOWN_SECONDS" ]; then
  send_bark "[P1][宿主机] CnCopy 实例异常 ($(hostname))" "$BODY"
  PREV_SENT="$NOW"
fi

printf 'PREV_STATUS=firing\nPREV_SENT=%s\n' "$PREV_SENT" > "$STATE_FILE"
exit 1
