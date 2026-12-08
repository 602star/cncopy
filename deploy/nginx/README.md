# 部署侧 nginx 模板(D7)

反向代理 + 安全头。web/admin/gateway 各自独立服务,由 nginx 按 Host 路由。

## 快速生成

```bash
# 从 .env 和 SQLite 站点数据自动生成配置
bash deploy/scripts/generate-nginx-config.sh

# 校验
nginx -t -c deploy/nginx/generated/nginx.conf

# 部署
cp deploy/nginx/generated/*.conf /etc/nginx/
nginx -s reload
```

## 文件

| 文件 | 作用 |
|---|---|
| `nginx.conf` | 主配置(events + http),include `real-ip.conf` 与三个 server 块 |
| `real-ip.conf` | 真实客户端 IP 还原(Cloudflare IPv4/IPv6 + 内网/Docker 反代) |
| `security-headers.conf` | 共享安全头(CSP/HSTS/X-Frame-Options/Referrer-Policy/Permissions-Policy) |
| `site.conf.template` | 站点 Host → `web:3000` |
| `admin.conf` | 后台 Host → `admin:3001` |
| `download.conf` | 下载 Host → `gateway:8080`(大文件流式,`proxy_buffering off`) |
| `generated/` | 由 `generate-nginx-config.sh` 自动生成(不提交 Git) |

## 占位符

替换以下占位后部署(nginx 不支持运行时变量展开 `add_header` 值,故用文本替换):

| 占位符 | 含义 |
|---|---|
| `<SITE_DOMAIN>` / `<WWW_DOMAIN>` | 站点主域 / www 别名 |
| `<ADMIN_HOST>` | 后台内部域名(不对外公开) |
| `<DOWNLOAD_DOMAIN>` | 站点下载域(对应 `sites.download_domain`) |
| `<UMAMI_HOST>` | 自托管 Umami 域名(无则从 CSP 中删除 `script-src`/`connect-src` 对应来源) |

## 校验与上线

1. 运行 `bash deploy/scripts/generate-nginx-config.sh` 生成配置。
2. `nginx -t -c deploy/nginx/generated/nginx.conf` 校验语法。
3. 复制 `generated/*.conf` 到 `/etc/nginx/`。
4. `nginx -s reload`。

## 真实客户端 IP（Cloudflare 与反向代理）

`real-ip.conf` 内置了回环/私网与 Cloudflare 官方 IPv4/IPv6 回源段，默认使用 `real_ip_header X-Forwarded-For; real_ip_recursive on;`，同时兼容：

- **Cloudflare Proxy / Cloudflare Tunnel → Nginx → 应用**
- **外置反代（Nginx / Caddy / SLB）→ Nginx → 应用**（在 `.env` 配置 `TRUSTED_PROXY_CIDRS` 后重新运行 `generate-nginx-config.sh` 即可自动写入 `set_real_ip_from`）

若确认 100% 仅走 Cloudflare，可在 `.env` 设置 `TRUST_PROXY_MODE=cloudflare`（生成 `real_ip_header CF-Connecting-IP;`）；若不使用 Cloudflare、仅用普通反代，可设为 `TRUST_PROXY_MODE=proxy`（忽略 `CF-Connecting-IP` 防伪造）。

## CORS

默认同源,`security-headers.conf` 不输出 `Access-Control-*`。确需跨域时按文件内注释显式开启。
