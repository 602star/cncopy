#!/usr/bin/env bash
# ============================================================
#  CN Copy Platform - Standalone Download Gateway Deploy
#  将下载网关部署到独立节点（不依赖 pnpm/Node.js/全量代码）
#
#  用法:
#    bash deploy/scripts/deploy-gateway.sh [--node-id NODE01] [--arch-only]
#
#  选项:
#    --node-id      节点标识（默认 NODE01）
#    --arch-only    仅编译二进制，不部署到本地
#    --target HOST  远程部署目标 (user@host)
#    --help         显示帮助
#
#  示例:
#    # 本机部署
#    bash deploy/scripts/deploy-gateway.sh
#
#    # 编译并部署到远程节点
#    bash deploy/scripts/deploy-gateway.sh --node-id DL-02 --target root@192.168.1.20
#
#    # 仅编译二进制（用于 CI 构建产物）
#    bash deploy/scripts/deploy-gateway.sh --arch-only
# ============================================================
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GATEWAY_SRC="$REPO_ROOT/apps/download-gateway"
BUILD_DIR="$REPO_ROOT/.build"
NODE_ID="NODE01"
TARGET=""
ARCH_ONLY=false

# --- 颜色 ---
GREEN='\033[0;32m'; CYAN='\033[0;36m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; NC='\033[0m'
info()    { echo -e "${GREEN}[GATEWAY]${NC} $*"; }
step()    { echo -e "${CYAN}  →${NC} $*"; }
warn()    { echo -e "${YELLOW}[WARN]${NC} $*"; }
err_exit(){ echo -e "${RED}[ERROR]${NC} $*"; exit 1; }

# --- 参数解析 ---
while [[ $# -gt 0 ]]; do
  case "$1" in
    --node-id) NODE_ID="$2"; shift 2 ;;
    --target)  TARGET="$2"; shift 2 ;;
    --arch-only) ARCH_ONLY=true; shift ;;
    --help|-h)
      head -22 "$0" | sed -n '4,22p' | sed 's/^# //; s/^#//'
      exit 0
      ;;
    *) err_exit "Unknown option: $1" ;;
  esac
done
[[ "$NODE_ID" =~ ^[a-zA-Z0-9._-]{1,64}$ ]] || err_exit "Invalid node identifier"

# ============================================================
#  Stage 1: 编译 Go 二进制
# ============================================================
info "Stage 1/3: Building Go gateway binary..."

if ! command -v go &>/dev/null; then
  err_exit "Go not found. Install Go 1.26.x: https://go.dev/dl/"
fi

GO_VERSION=$(go version | grep -oP 'go\K[0-9]+\.[0-9]+' || echo "0.0")
if [ "$(printf '%s\n' "1.26" "$GO_VERSION" | sort -V | head -1)" != "1.26" ]; then
  warn "Go >= 1.26 recommended (current: $GO_VERSION)"
fi

mkdir -p "$BUILD_DIR"

# 编译：CGO-free，纯 Go SQLite 驱动
(
  cd "$GATEWAY_SRC"
  CGO_ENABLED=0 GOOS=linux GOARCH=amd64 \
    go build -trimpath -ldflags="-s -w" -o "$BUILD_DIR/gateway" ./cmd/gateway
)

BIN_SIZE=$(du -h "$BUILD_DIR/gateway" | cut -f1)
info "  Gateway binary built: $BUILD_DIR/gateway ($BIN_SIZE)"

if $ARCH_ONLY; then
  info "Binary ready at: $BUILD_DIR/gateway"
  info "To deploy: scp $BUILD_DIR/gateway user@host:/opt/cncopy-gateway/"
  exit 0
fi

# ============================================================
#  Stage 2: 准备部署文件
# ============================================================
info "Stage 2/3: Preparing deployment payload..."

DEPLOY_DIR="$BUILD_DIR/gateway-deploy-$NODE_ID"
rm -rf "$DEPLOY_DIR"
mkdir -p "$DEPLOY_DIR"

# 二进制
cp "$BUILD_DIR/gateway" "$DEPLOY_DIR/gateway"
chmod +x "$DEPLOY_DIR/gateway"

# 环境变量模板（网关最小集）
cat > "$DEPLOY_DIR/.env.gateway" << 'EOF'
# ============================================================
#  CN Copy Platform - Download Gateway 环境变量
#  多个网关进程与控制库同机部署，分别配置节点编号与缓存目录。
# ============================================================

# 只信任会覆盖 X-Cncopy-Download-Id 的直接代理 IP/CIDR，默认不信任
GATEWAY_RETRY_PROXY_CIDRS=
# 连续等待上游正文的超时，正常下载不受总时长限制
GATEWAY_ORIGIN_IDLE_TIMEOUT=45s
GATEWAY_DATABASE_URL=file:/opt/cncopy/data/cncopy.db
# 控制库需要写入票据扣次，不能使用 NFS/SMB 跨机共享 SQLite。

# Ticket 签名密钥（必须与 web/admin 的 TICKET_SIGNING_SECRET 一致）
TICKET_SIGNING_SECRET=CHANGE_ME

# 本节点缓存根目录（可丢弃数据，建议独立 NVMe 分区）
CACHE_ROOT=/var/cache/release-gateway
CACHE_META_DB=/var/cache/release-gateway/cache.db
CACHE_PREWARM_ENABLED=false
# 启用前确认所有资产有可信 SHA256，并预留整文件缓存空间
GATEWAY_STRICT_INTEGRITY=false

# 缓存策略（JSON 路径或内联，缺省使用内置默认策略）
# CACHE_POLICY_CONFIG=

# 允许回源的可信 GitHub/CDN 域名
TRUSTED_GITHUB_HOSTS=github.com,objects.githubusercontent.com,codeload.github.com,release-assets.githubusercontent.com

# 监听端口
GATEWAY_PORT=8080

# 可选 GeoIP 数据库(GeoLite2-Country.mmdb 路径;为空则禁用「国家/地区分布」统计)
# GEOIP_DB=/opt/cncopy/data/GeoLite2-Country.mmdb
# 可选 GeoIP 城市库(GeoLite2-City.mmdb;为空则禁用「城市分布」统计)
# GEOIP_CITY_DB=/opt/cncopy/data/GeoLite2-City.mmdb
# 可选 GeoIP ASN 库(GeoLite2-ASN.mmdb;为空则禁用「运营商/ASN」统计)
# GEOIP_ASN_DB=/opt/cncopy/data/GeoLite2-ASN.mmdb

# 独立节点部署:关闭同机直写心跳/指标(跨机无法直写控制库),改用 METRICS_REPORT_URL 上报。
# 若本 gateway 与 web/admin 同机共享控制库,保持 true 即可自动纳入节点列表。
NODE_SELF_REPORT=false
# 指标上报地址(独立节点通过 Router API 上报;同机直写时可为空)
# METRICS_REPORT_URL=https://web.example.cn/api/router/metrics
# GATEWAY_INTERNAL_TOKEN=与上报接收端一致
# 本节点对外地址(供 Router 决策与节点列表展示)
NODE_ENDPOINT=
EOF
printf 'NODE_ID=%s\n' "$NODE_ID" >> "$DEPLOY_DIR/.env.gateway"

# 安装脚本
cat > "$DEPLOY_DIR/install.sh" << INSTALL_SCRIPT
#!/usr/bin/env bash
set -euo pipefail

NODE_ID="$NODE_ID"
INSTALL_DIR="/opt/cncopy-gateway"
CACHE_DIR="/var/cache/release-gateway"
SVC_USER="cncopy"

echo "=== Installing CN Copy Gateway (\$NODE_ID) ==="

# 1. 创建用户
if ! id "\$SVC_USER" &>/dev/null; then
  useradd -r -s /usr/sbin/nologin -d "\$INSTALL_DIR" "\$SVC_USER" || true
fi

# 2. 安装目录
mkdir -p "\$INSTALL_DIR"
cp gateway "\$INSTALL_DIR/gateway"
chmod 755 "\$INSTALL_DIR/gateway"
chown -R "\$SVC_USER:\$SVC_USER" "\$INSTALL_DIR"

# 3. 环境变量（首次不覆盖）
if [ ! -f "\$INSTALL_DIR/.env" ]; then
  cp .env.gateway "\$INSTALL_DIR/.env"
  chmod 600 "\$INSTALL_DIR/.env"
  chown "\$SVC_USER:\$SVC_USER" "\$INSTALL_DIR/.env"
  echo "  .env created — edit \$INSTALL_DIR/.env to set TICKET_SIGNING_SECRET"
else
  echo "  .env already exists, skipping."
fi

# 4. 缓存目录
mkdir -p "\$CACHE_DIR"
chown "\$SVC_USER:\$SVC_USER" "\$CACHE_DIR"

# 5. systemd 服务
cat > /etc/systemd/system/cncopy-gateway.service << 'SVC'
[Unit]
Description=CN Copy Platform - Download Gateway (NODE_ID_PLACEHOLDER)
After=network.target

[Service]
Type=simple
User=SVC_USER_PLACEHOLDER
Group=SVC_USER_PLACEHOLDER
WorkingDirectory=INSTALL_DIR_PLACEHOLDER
EnvironmentFile=INSTALL_DIR_PLACEHOLDER/.env
ExecStart=INSTALL_DIR_PLACEHOLDER/gateway
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal
SyslogIdentifier=cncopy-gateway

# 安全加固
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadWritePaths=CACHE_DIR_PLACEHOLDER
ReadOnlyPaths=INSTALL_DIR_PLACEHOLDER

[Install]
WantedBy=multi-user.target
SVC

sed -i "s|NODE_ID_PLACEHOLDER|\$NODE_ID|g" /etc/systemd/system/cncopy-gateway.service
sed -i "s|SVC_USER_PLACEHOLDER|\$SVC_USER|g" /etc/systemd/system/cncopy-gateway.service
sed -i "s|INSTALL_DIR_PLACEHOLDER|\$INSTALL_DIR|g" /etc/systemd/system/cncopy-gateway.service
sed -i "s|CACHE_DIR_PLACEHOLDER|\$CACHE_DIR|g" /etc/systemd/system/cncopy-gateway.service

systemctl daemon-reload
systemctl enable cncopy-gateway
systemctl start cncopy-gateway

echo ""
echo "=== Gateway \$NODE_ID installed ==="
echo "  Binary:  \$INSTALL_DIR/gateway"
echo "  Config:  \$INSTALL_DIR/.env"
echo "  Cache:   \$CACHE_DIR"
echo "  Status:  systemctl status cncopy-gateway"
echo "  Logs:    journalctl -u cncopy-gateway -f"
echo "  Health:  curl http://localhost:8080/healthz"
INSTALL_SCRIPT

chmod +x "$DEPLOY_DIR/install.sh"

info "  Payload ready: $DEPLOY_DIR/"

# ============================================================
#  Stage 3: 部署
# ============================================================
info "Stage 3/3: Deploying..."

if [ -n "$TARGET" ]; then
  # 远程部署
  step "Sending payload to $TARGET..."
  rsync -avz --delete "$DEPLOY_DIR/" "$TARGET:/tmp/cncopy-gateway-deploy/"
  ssh "$TARGET" "cd /tmp/cncopy-gateway-deploy && bash install.sh"
  info "Gateway $NODE_ID deployed to $TARGET"
else
  # 本地部署（需要 root）
  if [ "$(id -u)" -ne 0 ]; then
    warn "Local deployment requires root. Run with sudo:"
    warn "  sudo bash $DEPLOY_DIR/install.sh"
    warn ""
    warn "Or deploy remotely:"
    warn "  bash $0 --node-id $NODE_ID --target user@host"
    exit 0
  fi
  (cd "$DEPLOY_DIR" && bash install.sh)
  info "Gateway $NODE_ID installed locally"
fi

echo ""
echo -e "${GREEN}============================================================${NC}"
echo -e "${GREEN}  Gateway $NODE_ID deployment complete${NC}"
echo -e "${GREEN}============================================================${NC}"
echo ""
echo "  Next steps:"
echo "  1. Edit TICKET_SIGNING_SECRET in .env (must match web/admin)"
echo "  2. Ensure GATEWAY_DATABASE_URL points to the shared SQLite file"
echo "  3. Register this node in the admin panel (Router API)"
echo "  4. Verify: curl http://<host>:8080/healthz"
echo "  5. Add to nginx upstream: bash deploy/scripts/router-update.sh"
echo ""