#!/usr/bin/env bash
# generate-nginx-config.sh — 从 .env 和 SQLite 站点数据生成 nginx 配置
#
# 用法:
#   cd <repo-root>
#   bash deploy/scripts/generate-nginx-config.sh
#
# 前置条件:
#   - .env 文件存在且配置了 APP_BASE_DOMAIN / ADMIN_HOST / ANALYTICS_HOST
#   - data/cncopy.db 存在
#   - sqlite3 CLI 可用 (或通过 better-sqlite3 脚本)
#
# 输出到 deploy/nginx/generated/:
#   - site.conf       (每个 ACTIVE 站点一个 server 块)
#   - admin.conf
#   - download.conf
#   - security-headers.conf

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
OUT_DIR="$REPO_ROOT/deploy/nginx/generated"
TEMPLATE_DIR="$REPO_ROOT/deploy/nginx"
DB_FILE="$REPO_ROOT/data/cncopy.db"

# ---- 加载 .env ----
if [ -f "$REPO_ROOT/.env" ]; then
  set -a
  # shellcheck source=/dev/null
  . "$REPO_ROOT/.env"
  set +a
fi

ADMIN_HOST="${ADMIN_HOST:-}"
APP_BASE_DOMAIN="${APP_BASE_DOMAIN:-}"
UMAMI_HOST="${UMAMI_HOST:-}"

# ---- 输出目录 ----
mkdir -p "$OUT_DIR"

# ---- 生成 security-headers.conf ----
echo "[nginx-gen] generating security-headers.conf..."
if [ -n "$UMAMI_HOST" ]; then
  UMAMI_ORIGIN="https://${UMAMI_HOST}"
else
  UMAMI_ORIGIN=""
fi

# CSP 模板
CSP="default-src 'self'; img-src 'self' https: data:; script-src 'self' 'unsafe-inline'"
if [ -n "$UMAMI_ORIGIN" ]; then
  CSP="${CSP} ${UMAMI_ORIGIN}"
fi
CSP="${CSP}; connect-src 'self'"
if [ -n "$UMAMI_ORIGIN" ]; then
  CSP="${CSP} ${UMAMI_ORIGIN}"
fi
CSP="${CSP}; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"

cat > "$OUT_DIR/security-headers.conf" << EOF
# 自动生成于 $(date -u +"%Y-%m-%dT%H:%M:%SZ")
# 由 deploy/scripts/generate-nginx-config.sh 生成，请勿手动编辑。

add_header Content-Security-Policy "${CSP}" always;
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=(), interest-cohort=()" always;

# CORS: 默认同源。
# 如需跨域，在对应 location 中显式添加:
#   add_header Access-Control-Allow-Origin "https://<ALLOWED_ORIGIN>" always;
EOF

# ---- 生成 admin.conf ----
if [ -n "$ADMIN_HOST" ]; then
  echo "[nginx-gen] generating admin.conf for $ADMIN_HOST..."
  cat > "$OUT_DIR/admin.conf" << EOF
# 自动生成于 $(date -u +"%Y-%m-%dT%H:%M:%SZ")
# 后台虚拟主机

server {
    listen 80;
    listen [::]:80;
    server_name ${ADMIN_HOST};

    include /etc/nginx/security-headers.conf;

    location / {
        proxy_pass http://admin:3001;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF
else
  echo "[nginx-gen] WARNING: ADMIN_HOST not set, skipping admin.conf"
fi

# ---- 从 SQLite 读取站点数据 ----
echo "[nginx-gen] reading sites from SQLite..."

# 使用 sqlite3 CLI 查询站点数据
query_sites() {
  sqlite3 -json "$DB_FILE" "
    SELECT
      s.id,
      s.domain,
      s.www_domain,
      s.download_domain
    FROM sites s
    WHERE s.status = 'ACTIVE'
  " 2>/dev/null || echo "[]"
}

SITES_JSON=$(query_sites)

# ---- 生成 site.conf ----
echo "[nginx-gen] generating site.conf..."
SITE_CONF="$OUT_DIR/site.conf"
: > "$SITE_CONF"

# 解析 JSON 并生成每个站点的 server 块
# 使用 node 解析 JSON (更可靠)
node -e "
const sites = JSON.parse(process.argv[1]);
let output = '# 自动生成于 ' + new Date().toISOString() + '\n';
output += '# 由 deploy/scripts/generate-nginx-config.sh 生成，请勿手动编辑。\n\n';

for (const site of sites) {
  const domains = [site.domain];
  if (site.www_domain && site.www_domain !== site.domain) {
    domains.push(site.www_domain);
  }
  const serverName = domains.join(' ');

  output += 'server {\n';
  output += '    listen 80;\n';
  output += '    listen [::]:80;\n';
  output += '    server_name ' + serverName + ';\n\n';
  output += '    include /etc/nginx/security-headers.conf;\n\n';
  output += '    location / {\n';
  output += '        proxy_pass http://web:3000;\n';
  output += '        proxy_http_version 1.1;\n';
  output += '        proxy_set_header Host \$host;\n';
  output += '        proxy_set_header X-Real-IP \$remote_addr;\n';
  output += '        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;\n';
  output += '        proxy_set_header X-Forwarded-Proto \$scheme;\n';
  output += '    }\n';
  output += '}\n\n';
}

process.stdout.write(output);
" "$SITES_JSON" >> "$SITE_CONF"

# ---- 生成 download.conf ----
echo "[nginx-gen] generating download.conf..."
DOWNLOAD_CONF="$OUT_DIR/download.conf"
: > "$DOWNLOAD_CONF"

node -e "
const sites = JSON.parse(process.argv[1]);
let output = '# 自动生成于 ' + new Date().toISOString() + '\n';
output += '# 下载域名虚拟主机\n\n';

for (const site of sites) {
  if (!site.download_domain) continue;
  output += 'server {\n';
  output += '    listen 80;\n';
  output += '    listen [::]:80;\n';
  output += '    server_name ' + site.download_domain + ';\n\n';
  output += '    include /etc/nginx/security-headers.conf;\n\n';
  output += '    location / {\n';
  output += '        proxy_pass http://gateway:8080;\n';
  output += '        proxy_http_version 1.1;\n';
  output += '        proxy_set_header Host \$host;\n';
  output += '        proxy_set_header X-Real-IP \$remote_addr;\n';
  output += '        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;\n';
  output += '        proxy_set_header X-Forwarded-Proto \$scheme;\n';
  output += '        proxy_buffering off;\n';
  output += '        proxy_request_buffering off;\n';
  output += '        proxy_read_timeout 600s;\n';
  output += '        proxy_send_timeout 600s;\n';
  output += '        send_timeout 600s;\n';
  output += '    }\n';
  output += '}\n\n';
}

process.stdout.write(output);
" "$SITES_JSON" >> "$DOWNLOAD_CONF"

# ---- 生成 nginx.conf ----
echo "[nginx-gen] generating nginx.conf..."
cat > "$OUT_DIR/nginx.conf" << 'EOF'
# 自动生成 — 入口配置
events {
    worker_connections 1024;
}

http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;
    sendfile on;
    keepalive_timeout 65;
    server_tokens off;

    # 兑底：未匹配任何 server_name 的 Host 直接断开(444)。
    server {
        listen 80 default_server;
        listen [::]:80 default_server;
        server_name _;
        return 444;
    }

    include /etc/nginx/site.conf;
    include /etc/nginx/admin.conf;
    include /etc/nginx/download.conf;
}
EOF

echo "[nginx-gen] done. Output in $OUT_DIR/"
echo "[nginx-gen] verify with: nginx -t -c $OUT_DIR/nginx.conf"