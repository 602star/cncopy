#!/usr/bin/env bash
# generate-nginx-config.sh — 从 .env 和 SQLite 站点数据生成 nginx 配置
#
# 用法:
#   cd <repo-root>
#   bash deploy/scripts/generate-nginx-config.sh [--preview]
#   NGINX_BIN 可指定校验工具；NGINX_INTAKE_BATCH 可提前为已接入的草稿预留域名。
#
# 前置条件:
#   - .env 文件存在且配置了 APP_BASE_DOMAIN / ADMIN_HOST / ANALYTICS_HOST
#   - data/cncopy.db 存在
#   - Python 3 和 Node.js 可用
#
# 输出到 deploy/nginx/generated/:
#   - site.conf       (每个 ACTIVE 站点一个 server 块)
#   - admin.conf
#   - download.conf
#   - real-ip.conf    (Cloudflare + 反向代理真实 IP 还原配置)
#   - security-headers.conf

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
OUT_DIR="$REPO_ROOT/deploy/nginx/generated"
TEMPLATE_DIR="$REPO_ROOT/deploy/nginx"
DB_FILE="$REPO_ROOT/data/cncopy.db"
if [ -f "$REPO_ROOT/database/cncopy.db" ]; then DB_FILE="$REPO_ROOT/database/cncopy.db"; fi
if [ -f "$REPO_ROOT/data/database/cncopy.db" ]; then DB_FILE="$REPO_ROOT/data/database/cncopy.db"; fi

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
TRUST_PROXY_MODE="${TRUST_PROXY_MODE:-auto}"
TRUSTED_PROXY_CIDRS="${TRUSTED_PROXY_CIDRS:-}"
REAL_IP_HEADER="${REAL_IP_HEADER:-}"
# 上游地址默认指向宿主机本地端口（适配 compose.prod.yml 127.0.0.1 绑定与裸机部署）；
# 若 Nginx 与应用同处 Docker 网络，可覆盖为 web:3456 / admin:3457 / gateway:3458
NGINX_WEB_UPSTREAM="${NGINX_WEB_UPSTREAM:-127.0.0.1:3456}"
NGINX_ADMIN_UPSTREAM="${NGINX_ADMIN_UPSTREAM:-127.0.0.1:3457}"
NGINX_GATEWAY_UPSTREAM="${NGINX_GATEWAY_UPSTREAM:-127.0.0.1:3458}"

# ---- 输出目录 ----
TARGET="$OUT_DIR"
STAGE="$(mktemp -d)"
trap 'rm -r -- "$STAGE"' EXIT
OUT_DIR="$STAGE"
DB_FILE="${NGINX_DB_FILE:-$DB_FILE}"
case "${1:-}" in ""|--preview) ;; *) echo 'usage: generate-nginx-config.sh [--preview]' >&2; exit 2;; esac

# ---- 生成 real-ip.conf ----
echo "[nginx-gen] generating real-ip.conf (mode=${TRUST_PROXY_MODE})..."
{
  echo "# 自动生成于 $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
  echo "# 由 deploy/scripts/generate-nginx-config.sh 生成，请勿手动编辑。"
  echo ""
  if [ "$TRUST_PROXY_MODE" = "off" ] || [ "$TRUST_PROXY_MODE" = "none" ] || [ "$TRUST_PROXY_MODE" = "direct" ]; then
    echo "# TRUST_PROXY_MODE=${TRUST_PROXY_MODE}：禁用代理真实 IP 还原。"
  else
    cat << 'REALIP_INTERNAL'
# 1. 回环与内网 / Docker / cloudflared / 同机反代
set_real_ip_from 127.0.0.1;
set_real_ip_from ::1;
set_real_ip_from 10.0.0.0/8;
set_real_ip_from 172.16.0.0/12;
set_real_ip_from 192.168.0.0/16;
set_real_ip_from fc00::/7;
REALIP_INTERNAL
    if [ "$TRUST_PROXY_MODE" != "proxy" ] && [ "$TRUST_PROXY_MODE" != "reverse-proxy" ]; then
      cat << 'REALIP_CF'

# 2. Cloudflare 官方 IPv4 / IPv6 回源段
set_real_ip_from 173.245.48.0/20;
set_real_ip_from 103.21.244.0/22;
set_real_ip_from 103.22.200.0/22;
set_real_ip_from 103.31.4.0/22;
set_real_ip_from 141.101.64.0/18;
set_real_ip_from 108.162.192.0/18;
set_real_ip_from 190.93.240.0/20;
set_real_ip_from 188.114.96.0/20;
set_real_ip_from 197.234.240.0/22;
set_real_ip_from 198.41.128.0/17;
set_real_ip_from 162.158.0.0/15;
set_real_ip_from 104.16.0.0/13;
set_real_ip_from 104.24.0.0/14;
set_real_ip_from 172.64.0.0/13;
set_real_ip_from 131.0.72.0/22;
set_real_ip_from 2400:cb00::/32;
set_real_ip_from 2606:4700::/32;
set_real_ip_from 2803:f800::/32;
set_real_ip_from 2405:b500::/32;
set_real_ip_from 2405:8100::/32;
set_real_ip_from 2a06:98c0::/29;
set_real_ip_from 2c0f:f248::/32;
REALIP_CF
    fi
    if [ -n "$TRUSTED_PROXY_CIDRS" ]; then
      echo ""
      echo "# 3. 自定义可信反向代理段（TRUSTED_PROXY_CIDRS）"
      IFS=',' read -ra _CIDRS <<< "$TRUSTED_PROXY_CIDRS"
      for _c in "${_CIDRS[@]}"; do
        _c="$(echo "$_c" | xargs)"
        if [ -n "$_c" ]; then
          echo "set_real_ip_from ${_c};"
        fi
      done
    fi
    echo ""
    if [ -n "$REAL_IP_HEADER" ]; then
      echo "real_ip_header ${REAL_IP_HEADER};"
    elif [ "$TRUST_PROXY_MODE" = "cloudflare" ] || [ "$TRUST_PROXY_MODE" = "cf" ]; then
      echo "real_ip_header CF-Connecting-IP;"
    else
      echo "real_ip_header X-Forwarded-For;"
    fi
    echo "real_ip_recursive on;"
  fi
} > "$OUT_DIR/real-ip.conf"

# ---- 生成 security-headers.conf ----
echo "[nginx-gen] generating security-headers.conf..."
if [ -n "$UMAMI_HOST" ]; then
  UMAMI_ORIGIN="https://${UMAMI_HOST}"
else
  UMAMI_ORIGIN=""
fi

# CSP 模板
CSP="default-src 'self'; img-src 'self' https: data:; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com"
if [ -n "$UMAMI_ORIGIN" ]; then
  CSP="${CSP} ${UMAMI_ORIGIN}"
fi
CSP="${CSP}; connect-src 'self' https://challenges.cloudflare.com"
if [ -n "$UMAMI_ORIGIN" ]; then
  CSP="${CSP} ${UMAMI_ORIGIN}"
fi
CSP="${CSP}; frame-src 'self' https://challenges.cloudflare.com; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"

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
: > "$OUT_DIR/admin.conf"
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

    # 允许后台手动上传资产包 / 导入站点定义包 / 恢复 SQLite 快照（避免 Nginx 默认 1m 报 413）
    client_max_body_size 512m;

    # Prometheus 指标仅限内网抓取，禁止通过反向代理对外暴露
    location = /api/metrics {
        return 404;
    }

    location / {
        proxy_pass http://${NGINX_ADMIN_UPSTREAM};
        proxy_http_version 1.1;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$forwarded_proto;
    }
}
EOF
else
  echo "[nginx-gen] WARNING: ADMIN_HOST not set, skipping admin.conf"
fi

# ---- 从 SQLite 读取站点数据 ----
echo "[nginx-gen] reading sites from SQLite..."

# 使用与请求解析相同的已启用主机清单，不经命令行传递整批域名。
python3 - "$DB_FILE" > "$STAGE/hosts.json" <<'PYHOST'
import json, os, re, sqlite3, sys
from pathlib import Path
db = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + "?mode=ro", uri=True)
records = {}
for sid,domain,hostname,kind,canonical in db.execute("""
    SELECT s.id,s.domain,h.hostname,h.host_type,h.is_canonical
    FROM sites s LEFT JOIN site_hosts h ON h.site_id=s.id AND h.enabled=1
    WHERE s.status='ACTIVE' OR (s.status='DRAFT' AND EXISTS (
        SELECT 1 FROM import_rows r WHERE r.batch=? AND r.site_id=s.id AND r.state='done'))
    ORDER BY s.id,h.id""", (os.environ.get('NGINX_INTAKE_BATCH',''),)):
    if not hostname or not re.fullmatch(r"[a-z0-9][a-z0-9.-]*", hostname):
        sys.exit(f"Invalid or missing enabled host for site {sid}")
    item=records.setdefault(sid,dict(domain=domain,primary=[],aliases=[],downloads=[]))
    if kind=="PRIMARY":
        if not canonical: sys.exit(f"Noncanonical primary for site {sid}")
        item["primary"].append(hostname)
    elif kind=="ALIAS": item["aliases"].append(hostname)
    elif kind=="DOWNLOAD": item["downloads"].append(hostname)
for sid, item in records.items():
    if item["primary"] != [item["domain"]]: sys.exit(f"Primary mismatch for site {sid}")
print(json.dumps(list(records.values())))
PYHOST

# ---- 生成 site.conf ----
echo "[nginx-gen] generating site.conf..."
SITE_CONF="$OUT_DIR/site.conf"
: > "$SITE_CONF"

# 解析 JSON 并生成每个站点的 server 块
# 使用 node 解析 JSON (更可靠)
node -e "
const sites = JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));
let output = '# 自动生成于 ' + new Date().toISOString() + '\n';
output += '# 由 deploy/scripts/generate-nginx-config.sh 生成，请勿手动编辑。\n\n';

for (const site of sites) {
  const domains = [site.domain,...site.aliases];
  const serverName = domains.join(' ');

  output += 'server {\n';
  output += '    listen 80;\n';
  output += '    listen [::]:80;\n';
  output += '    server_name ' + serverName + ';\n\n';
  output += '    include /etc/nginx/security-headers.conf;\n\n';
  output += '    location = /api/metrics {\n';
  output += '        return 404;\n';
  output += '    }\n\n';
  output += '    location / {\n';
  output += '        proxy_pass http://' + process.argv[2] + ';\n';
  output += '        proxy_http_version 1.1;\n';
  output += '        proxy_set_header Host \$host;\n';
  output += '        proxy_set_header X-Real-IP \$remote_addr;\n';
  output += '        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;\n';
  output += '        proxy_set_header X-Forwarded-Proto \$forwarded_proto;\n';
  output += '    }\n';
  output += '}\n\n';
}

process.stdout.write(output);
" "$STAGE/hosts.json" "$NGINX_WEB_UPSTREAM" >> "$SITE_CONF"

# ---- 生成 download.conf ----
echo "[nginx-gen] generating download.conf..."
DOWNLOAD_CONF="$OUT_DIR/download.conf"
: > "$DOWNLOAD_CONF"

node -e "
const sites = JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));
let output = '# 自动生成于 ' + new Date().toISOString() + '\n';
output += '# 下载域名虚拟主机\n\n';

for (const site of sites) {
  if (!site.downloads.length) continue;
  output += 'server {\n';
  output += '    listen 80;\n';
  output += '    listen [::]:80;\n';
  output += '    server_name ' + site.downloads.join(' ') + ';\n\n';
  output += '    include /etc/nginx/security-headers.conf;\n\n';
  output += '    location = /metrics {\n';
  output += '        return 404;\n';
  output += '    }\n';
  output += '    location ^~ /internal/ {\n';
  output += '        return 404;\n';
  output += '    }\n\n';
  output += '    location / {\n';
  output += '        proxy_pass http://' + process.argv[2] + ';\n';
  output += '        proxy_http_version 1.1;\n';
  output += '        proxy_set_header Host \$host;\n';
  output += '        proxy_set_header X-Cncopy-Download-Id \$request_id;\n';
  output += '        proxy_set_header X-Real-IP \$remote_addr;\n';
  output += '        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;\n';
  output += '        proxy_set_header X-Forwarded-Proto \$forwarded_proto;\n';
  output += '        proxy_buffer_size 32k;\n';
  output += '        proxy_buffers 8 16k;\n';
  output += '        proxy_buffering off;\n';
  output += '        proxy_request_buffering off;\n';
  output += '        proxy_read_timeout 600s;\n';
  output += '        proxy_send_timeout 600s;\n';
  output += '        send_timeout 600s;\n';
  output += '    }\n';
  output += '}\n\n';
}

process.stdout.write(output);
" "$STAGE/hosts.json" "$NGINX_GATEWAY_UPSTREAM" >> "$DOWNLOAD_CONF"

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
    server_names_hash_max_size 4096;
    server_names_hash_bucket_size 128;

    # 真实客户端 IP 还原（Cloudflare + 反向代理）
    include /etc/nginx/real-ip.conf;

    # 透传上游协议（CF / 前置 LB 终结 TLS 时保留 https，否则回退 $scheme）
    map $http_x_forwarded_proto $forwarded_proto {
        default $http_x_forwarded_proto;
        ""      $scheme;
    }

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

# 使用本次生成的 include 文件进行语法检查，避免意外校验到系统中旧的站点配置。
validator="${NGINX_BIN:-$(command -v nginx || true)}"
if [ -n "$validator" ]; then
  check="$STAGE/check"
  mkdir -p "$check"
  cp "${NGINX_MIME_TYPES:-/etc/nginx/mime.types}" "$check/mime.types"
  for file in "$STAGE"/*.conf; do
    sed 's|include /etc/nginx/|include |g' "$file" > "$check/${file##*/}"
  done
  awk '{print} /^http \{/ {
    print "    access_log off;"
    print "    client_body_temp_path body;"
    print "    proxy_temp_path proxy;"
    print "    fastcgi_temp_path fastcgi;"
    print "    uwsgi_temp_path uwsgi;"
    print "    scgi_temp_path scgi;"
  }' "$check/nginx.conf" > "$check/test.conf"
  "$validator" -t -p "$check/" -e stderr -c test.conf -g "pid $check/nginx.pid; error_log stderr;"
else
  echo "[nginx-gen] nginx unavailable, syntax check skipped" >&2
fi
if [ "${1:-}" = --preview ]; then
  for file in site.conf download.conf admin.conf real-ip.conf security-headers.conf nginx.conf; do
    old="$TARGET/$file"; if [ ! -f "$old" ]; then old=/dev/null; fi
    diff -u -I '^# 自动生成' "$old" "$STAGE/$file" || [ "$?" -eq 1 ]
  done
  exit 0
fi
mkdir -p "$TARGET"
for file in "$STAGE"/*.conf; do cp "$file" "$TARGET/"; done
OUT_DIR="$TARGET"
echo "[nginx-gen] done. Output in $OUT_DIR/"
echo "[nginx-gen] verify with: nginx -t -c $OUT_DIR/nginx.conf"