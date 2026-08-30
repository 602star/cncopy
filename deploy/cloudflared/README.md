# Cloudflare Tunnel 模板

将 `config.yml.template` 替换占位后使用:

| 占位符 | 含义 |
|---|---|
| `<TUNNEL_ID>` | `cloudflared tunnel create <name>` 返回的 UUID |
| `<CREDENTIALS_PATH>` | `cloudflared tunnel token` 生成的 credentials 文件路径 |
| `<SITE_DOMAIN>` / `<ADMIN_HOST>` / `<DOWNLOAD_DOMAIN>` | 同 nginx 模板的域名占位 |

运行:

```bash
cloudflared tunnel --config config.yml run <name>
```

> 走 Tunnel 时 TLS 由 Cloudflare 终结,后端 nginx 监听 80 即可(见 `deploy/nginx/`)。
> 后台域名建议额外配置 Cloudflare Access 身份/IP 策略。
