#!/usr/bin/env bash
# CnCopy 新服务器首次安装脚本（GHCR 镜像 + 独立 Release 只读凭据 + Web 一键更新）
#
# 用法：
#   sudo bash install.sh
#
# 安全约定：
#   - GHCR 拉取凭据仅在宿主机执行 `docker login ghcr.io`，不进入镜像；
#   - 私有 Release 读取凭据写入受限权限的 data/secrets/release_read_token（chmod 600），仅挂载给 admin 容器。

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

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -e "$INSTALL_DIR/data/cncopy.db" ] || grep -q 'app_runtime:/app/runtime' "$INSTALL_DIR/compose.prod.yml" 2>/dev/null; then
  [ -f "$SCRIPT_DIR/migrate-storage.py" ] && [ -s "$INSTALL_DIR/data/cncopy.db" ] && \
    grep -q 'app_runtime:/app/runtime' "$INSTALL_DIR/compose.prod.yml" 2>/dev/null || \
    err "检测到旧数据布局。请核对原编排与 migrate-storage.py，避免启动空库。"
  info "检查并迁移旧版命名卷"
  python3 "$SCRIPT_DIR/migrate-storage.py" --root "$INSTALL_DIR" --apply
fi
if [ -f "$INSTALL_DIR/compose.yml" ] && ! grep -Eq 'source: \./(data/)?database$' "$INSTALL_DIR/compose.yml"; then
  err "安装目录存在其他 Compose 配置，已停止。"
fi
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
read -rp "请输入镜像标签（新装默认 latest，升级留空沿用原标签）: " IMAGE_TAG
SELECTED_TAG="$IMAGE_TAG"
IMAGE_TAG="${IMAGE_TAG:-latest}"
[[ "$IMAGE_TAG" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] || err "镜像标签格式不正确"

read -rp "是否同时启用 Go 下载网关 (download-gateway)? [y/N]: " ENABLE_GATEWAY

mkdir -p "$INSTALL_DIR"/{backups/full,cache}
if [ -f "$INSTALL_DIR/compose.yml" ] && grep -q 'source: ./database$' "$INSTALL_DIR/compose.yml"; then
  info "升级旧版挂载，保留原编排配置和凭据"
  template="$SCRIPT_DIR/../docker-compose/compose.prod.yml"
  [ -f "$template" ] || template="$SCRIPT_DIR/compose.prod.yml"
  grep -q '^  storage-init:' "$template" || err "缺少新版生产编排模板"
  (
    cd "$INSTALL_DIR"
    tmp="$(mktemp ./compose-upgrade.XXXXXX)"
    trap 'rm -f "$tmp" "$tmp.init"' EXIT
    # Preserve image, bind overrides and all other local service settings.
    awk '/^  storage-init:/{copy=1} /^  admin:/{copy=0} copy' "$template" > "$tmp.init"
    sed -E 's@\./(database|runtime|uploads|content|secrets|logs)(:|$)@./data/\1\2@g' compose.yml |
      awk -v init="$tmp.init" '/^  admin:$/ {while ((getline line < init)>0) print line; print; print "    depends_on:\n      storage-init:\n        condition: service_completed_successfully"; next} {print}' > "$tmp"
    rm "$tmp.init"
    grep -q '^  storage-init:' "$tmp" || err "未识别旧版编排，请核对服务配置"
    docker compose -f "$tmp" config -q
    docker compose -f "$tmp" pull storage-init
    docker compose -f compose.yml stop
    cp -p compose.yml "backups/compose-before-layout-$(date +%s).yml"
    mv "$tmp" compose.yml
  )
fi
if [ ! -f "$INSTALL_DIR/compose.yml" ]; then
  for template in "$SCRIPT_DIR/../docker-compose/compose.prod.yml" "$SCRIPT_DIR/compose.prod.yml" "$INSTALL_DIR/compose.prod.yml"; do
    if [ -f "$template" ] && grep -q '^  storage-init:' "$template"; then
      cp "$template" "$INSTALL_DIR/compose.yml"
      break
    fi
  done
fi
if [ -d "$INSTALL_DIR/database" ] || [ -d "$INSTALL_DIR/runtime" ] || [ -d "$INSTALL_DIR/secrets" ]; then
  (cd "$INSTALL_DIR" && docker compose -f compose.yml run --rm --no-deps storage-init)
fi
mkdir -p "$INSTALL_DIR"/data/{secrets,database,uploads,content/sites,runtime,logs}
chmod 700 "$INSTALL_DIR/data/secrets"

TOKEN_FILE="$INSTALL_DIR/data/secrets/release_read_token"
if [ -n "$RELEASE_TOKEN" ]; then
  printf '%s' "$RELEASE_TOKEN" > "$TOKEN_FILE"
elif [ ! -f "$TOKEN_FILE" ]; then
  # Compose requires a file even when GitHub accepts anonymous requests.
  touch "$TOKEN_FILE"
fi
chmod 600 "$TOKEN_FILE"
unset RELEASE_TOKEN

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

ADMIN_BIND=127.0.0.1:3457
WEB_BIND=127.0.0.1:3456
GATEWAY_BIND=127.0.0.1:3458
EOF
  chmod 600 "$INSTALL_DIR/.env"
  info "已生成随机配置：$INSTALL_DIR/.env（初始管理员密码：${ADMIN_PASS}，登录后请立即修改）"
else
  info "检测到已有 $INSTALL_DIR/.env，保留现有配置。"
  if [ -n "$SELECTED_TAG" ] && ! grep -qxF "IMAGE_TAG=$SELECTED_TAG" "$INSTALL_DIR/.env"; then
    tmp_env="$(mktemp "$INSTALL_DIR/.env.XXXXXX")"
    sed '/^IMAGE_TAG=/d' "$INSTALL_DIR/.env" > "$tmp_env"
    printf 'IMAGE_TAG=%s\n' "$SELECTED_TAG" >> "$tmp_env"
    mv "$tmp_env" "$INSTALL_DIR/.env"
  fi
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

# Preserve local overrides and never install a legacy template into the new layout.
cd "$INSTALL_DIR"
[ -f compose.yml ] || err "未找到新布局的 compose.prod.yml，请和安装脚本一同下载。"
if [ -f compose.prod.yml ] && [ ! -L compose.prod.yml ]; then
  cmp -s compose.prod.yml compose.yml || err "两个 Compose 文件配置不同，请检查本地修改。"
  rm compose.prod.yml
fi
ln -sfn compose.yml compose.prod.yml
for tool in snapshot.py check-mounts.sh sqlite-capacity.py; do
  if [ -f "$SCRIPT_DIR/$tool" ]; then
    mkdir -p data/tools
    if [ ! "$SCRIPT_DIR/$tool" -ef "data/tools/$tool" ]; then
      install -m 700 "$SCRIPT_DIR/$tool" "data/tools/$tool"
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
