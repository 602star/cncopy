#!/usr/bin/env bash
# CnCopy 新服务器首次安装脚本（GHCR 镜像 + 独立 Release 只读凭据 + Web 一键更新）
#
# 用法：
#   sudo bash install.sh
#
# 安全约定：
#   - GHCR 拉取凭据仅在宿主机执行 `docker login ghcr.io`，不进入镜像；
#   - 私有 Release 读取凭据写入受限权限的 secrets/release_read_token（chmod 600），仅挂载给 admin 容器。

set -euo pipefail
umask 077

INSTALL_DIR="${CNCOPY_INSTALL_DIR:-/opt/cncopy}"
case "$INSTALL_DIR" in /*) ;; *) INSTALL_DIR="$PWD/$INSTALL_DIR" ;; esac

info() { printf '\033[1;34m[install]\033[0m %s\n' "$*"; }
err() { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || err "请使用 sudo 或 root 权限运行本脚本。"
command -v docker >/dev/null 2>&1 || err "未检测到 Docker，请先安装 Docker Engine（https://docs.docker.com/engine/install/）。"
docker compose version >/dev/null 2>&1 || err "未检测到 Docker Compose v2 插件（docker compose）。"

ARCH="$(uname -m)"
info "检测到系统：$(uname -s) / ${ARCH}"

if [ -e "$INSTALL_DIR/data/cncopy.db" ] || grep -q 'app_runtime:/app/runtime' "$INSTALL_DIR/compose.prod.yml" 2>/dev/null; then
  err "检测到旧数据布局。请先运行 migrate-storage.py，避免启动空库或丢失历史版本。"
fi
if [ -f "$INSTALL_DIR/compose.yml" ] && ! grep -q 'source: ./database' "$INSTALL_DIR/compose.yml"; then
  err "安装目录存在其他 Compose 配置，已停止。"
fi
mkdir -p "$INSTALL_DIR"/{secrets,database,uploads,backups/full,content/sites,runtime,cache,logs}
chmod 700 "$INSTALL_DIR/secrets"

read -rp "请输入 GitHub 仓库（格式 owner/repo，例如 myorg/cncopy）: " GITHUB_REPO
[[ "$GITHUB_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || err "仓库名格式不正确"
GHCR_OWNER="$(echo "${GITHUB_REPO%%/*}" | tr '[:upper:]' '[:lower:]')"

read -rp "GHCR 用户名（公开镜像或已登录时留空）: " GHCR_USER
if [ -n "$GHCR_USER" ]; then
  read -rsp "GHCR 读取 Token（需 read:packages 权限，不会回显）: " GHCR_TOKEN
  echo
  [ -n "$GHCR_TOKEN" ] || err "GHCR Token 不能为空"
  printf '%s' "$GHCR_TOKEN" | docker login ghcr.io -u "$GHCR_USER" --password-stdin
  unset GHCR_TOKEN
fi

read -rsp "Release 只读 Token（私有仓库需 Contents: Read-only，公开仓库或保留现有凭据时留空）: " RELEASE_TOKEN
echo
TOKEN_FILE="$INSTALL_DIR/secrets/release_read_token"
if [ -n "$RELEASE_TOKEN" ]; then
  printf '%s' "$RELEASE_TOKEN" > "$TOKEN_FILE"
elif [ ! -f "$TOKEN_FILE" ]; then
  # Compose requires a file even when GitHub accepts anonymous requests.
  touch "$TOKEN_FILE"
fi
chmod 600 "$TOKEN_FILE"
unset RELEASE_TOKEN

read -rp "请输入初始镜像标签（默认 latest，或具体版本如 1.0.0）: " IMAGE_TAG
IMAGE_TAG="${IMAGE_TAG:-latest}"
[[ "$IMAGE_TAG" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] || err "镜像标签格式不正确"

read -rp "是否同时启用 Go 下载网关 (download-gateway)? [y/N]: " ENABLE_GATEWAY

# 生成强随机密钥（首次安装）
gen_hex() { openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
if [ ! -f "$INSTALL_DIR/.env" ]; then
  ADMIN_PASS="$(gen_hex | cut -c1-16)"
  cat > "$INSTALL_DIR/.env" <<EOF
GHCR_OWNER=${GHCR_OWNER}
IMAGE_TAG=${IMAGE_TAG}
UPDATE_GITHUB_REPO=${GITHUB_REPO}
UPDATE_CHANNEL=stable

ADMIN_USERNAME=admin
ADMIN_PASSWORD=${ADMIN_PASS}
SESSION_SECRET=$(gen_hex)
TICKET_SIGNING_SECRET=$(gen_hex)
REDEEM_CODE_PEPPER=$(gen_hex)

ADMIN_BIND=127.0.0.1:3001
WEB_BIND=127.0.0.1:3000
GATEWAY_BIND=127.0.0.1:8080
EOF
  chmod 600 "$INSTALL_DIR/.env"
  info "已生成随机配置：$INSTALL_DIR/.env（初始管理员密码：${ADMIN_PASS}，登录后请立即修改）"
else
  info "检测到已有 $INSTALL_DIR/.env，保留现有配置。"
fi

# 升级旧安装只补齐缺失/空值。重新生成派生密钥会破坏仍在售的库存。
chmod 600 "$INSTALL_DIR/.env"
for key in CARD_DERIVATION_SECRET CARD_SIGNING_SECRET; do
  if ! grep -Eq "^[[:space:]]*(export[[:space:]]+)?${key}[[:space:]]*=[[:space:]]*[^#[:space:]]" "$INSTALL_DIR/.env"; then
    value="$(gen_hex)"
    [ "${#value}" -eq 64 ] || err "生成 ${key} 失败"
    printf '\n%s=%s\n' "$key" "$value" >> "$INSTALL_DIR/.env"
    unset value
  fi
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# Preserve local overrides and never install a legacy template into the new layout.
cd "$INSTALL_DIR"
if [ ! -f compose.yml ]; then
  for template in "$SCRIPT_DIR/../docker-compose/compose.prod.yml" "$SCRIPT_DIR/compose.prod.yml" "$INSTALL_DIR/compose.prod.yml"; do
    if [ -f "$template" ] && grep -q 'source: ./database' "$template"; then
      cp "$template" compose.yml
      break
    fi
  done
fi
[ -f compose.yml ] || err "未找到新布局的 compose.prod.yml，请和安装脚本一同下载。"
if [ -f compose.prod.yml ] && [ ! -L compose.prod.yml ]; then
  cmp -s compose.prod.yml compose.yml || err "两个 Compose 文件配置不同，请检查本地修改。"
  rm compose.prod.yml
fi
ln -sfn compose.yml compose.prod.yml
for tool in snapshot.py check-mounts.sh sqlite-capacity.py; do
  if [ -f "$SCRIPT_DIR/$tool" ]; then
    mkdir -p tools
    if [ ! "$SCRIPT_DIR/$tool" -ef "tools/$tool" ]; then
      install -m 700 "$SCRIPT_DIR/$tool" "tools/$tool"
    fi
  fi
done
COMPOSE_ARGS=(-f compose.yml)
if [[ "${ENABLE_GATEWAY:-N}" =~ ^[Yy]$ ]]; then
  COMPOSE_ARGS+=(--profile download)
fi

# Fail closed for three-service deployments. Core-only installations explicitly opt out.
gateway_required=0
if [[ "${ENABLE_GATEWAY:-N}" =~ ^[Yy]$ ]]; then gateway_required=1; fi
env_tmp="$(mktemp "$INSTALL_DIR/.env.XXXXXX")"
sed '/^UPDATE_REQUIRE_GATEWAY=/d; /^COMPOSE_PROFILES=/d' "$INSTALL_DIR/.env" > "$env_tmp"
printf 'UPDATE_REQUIRE_GATEWAY=%s\n' "$gateway_required" >> "$env_tmp"
if [ "$gateway_required" = 1 ]; then printf 'COMPOSE_PROFILES=download\n' >> "$env_tmp"; fi
mv "$env_tmp" "$INSTALL_DIR/.env"

info "正在拉取镜像并启动服务..."
docker compose "${COMPOSE_ARGS[@]}" pull
info "等待所有启用的服务就绪..."
if ! docker compose "${COMPOSE_ARGS[@]}" up -d --wait --wait-timeout 180; then
  docker compose "${COMPOSE_ARGS[@]}" ps -a >&2 || true
  err "服务启动失败，请执行 docker compose -f $INSTALL_DIR/compose.yml logs 查看日志。"
fi
info "安装完成！"
docker compose "${COMPOSE_ARGS[@]}" ps
