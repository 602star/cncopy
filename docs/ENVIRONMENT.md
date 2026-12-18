# 环境变量参考

> 完整清单与 `.env.example` 一一对应。复制 `cp .env.example .env`（Windows：`copy .env.example .env`）后按需填写。
> **禁止提交任何真实 Secret**；生产环境通过系统环境 / Secret 管理器注入。
> 标注 `[消费方]` 表示实际读取该变量的服务；未标注为「占位」的为后续里程碑预留。

## 数据库（SQLite 单文件）

| 变量 | 默认值 | 消费方 | 说明 |
|------|--------|--------|------|
| `DATABASE_URL` | `file:./data/cncopy.db` | web / admin / db / workers | 控制库路径。相对路径以**仓库根**为基准；禁止指向 NFS/SMB 网络共享路径 |

## Web / Admin 会话与鉴权

| 变量 | 说明 |
|------|------|
| `APP_SECRET` | **统一主密钥（可选）**：配置后自动用 `HMAC-SHA256(APP_SECRET, "cncopy:secret:v1:<purpose>")` 派生 `SESSION_SECRET`、`TICKET_SIGNING_SECRET`、`REDEEM_CODE_PEPPER`、`CARD_DERIVATION_SECRET`、`CARD_SIGNING_SECRET`、`PREVIEW_SECRET`（TS 与 Go 网关一致）。任一独立变量非空时优先使用独立变量 |
| `APP_SECRET_FILE` | **持久化主密钥文件路径（可选）**：未设 `APP_SECRET` 时从该文件读取（默认 `<APP_RUNTIME_DIR>/.app-secret`）；`admin` 首次启动若文件不存在会自动生成 64 位随机密钥并持久化，`web` / `gateway` 只读共享 |
| `SESSION_SECRET` | 会话签名密钥（未配置 `APP_SECRET` 时生产必须替换为强随机值） |
| `ADMIN_PASSWORD` | 后台管理员密码（本地开发可用内置默认账号；生产通过 Secret 注入） |
| `ADMIN_HOST` | 后台管理域名（Host 识别） |
| `APP_BASE_DOMAIN` | 平台根域 / 内容 Host |
| `ANALYTICS_HOST` | 统计（Umami）域名 |

## GitHub 同步

| 变量 | 说明 |
|------|------|
| `GITHUB_APP_ID` | GitHub App ID（私有仓 API 授权） |
| `GITHUB_APP_PRIVATE_KEY` | GitHub App 私钥 |
| `GITHUB_APP_INSTALLATION_ID` | GitHub App 安装 ID |
| `EMBEDDED_GITHUB_SYNC` | Admin 内嵌 GitHub 同步，Compose 默认 true，使用 systemd timer 时设为 false |
| `GITHUB_TOKEN_PUBLIC` | 公开仓只读 Token |
| `GITHUB_TOKEN_PRIVATE` | 私有仓只读 Token |

## SEO / 搜索平台提交

| 变量 | 说明 |
|------|------|
| `INDEXNOW_KEY` | IndexNow 站点校验 Key |
| `BAIDU_SITE` | 百度站长平台站点 |
| `BAIDU_TOKEN` | 百度主动提交 Token |

## 兑换码 / 下载 Ticket / 预览

| 变量 | 消费方 | 说明 |
|------|--------|------|
| `REDEEM_CODE_PEPPER` | services（M6） | 兑换码 HMAC pepper，只存 Secret / 环境变量 |
| `TICKET_SIGNING_SECRET` | services / gateway | 下载 Ticket 签名密钥 |
| `PREVIEW_SECRET` | admin 签发 / web 验证 | 站点预览令牌签名密钥（与 ticket 隔离，可独立轮换） |

## 完整备份

在后台设置 `backup.full_enabled` 和 `backup.full_interval_hours`，默认关闭，开启后默认间隔 24 小时。只需配置负责运行维护任务的进程。完整备份包含数据库、站点目录和上传文件，需要 Python 3.9+、sqlite3 和 fcntl。详见 [完整备份与恢复](RUNBOOK.md#12-完整备份与恢复)。

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `FULL_BACKUP_DIR` | 数据库同目录的 `full-backups/` | 自动完整备份的持久化目录，后台和维护进程应指向同一位置 |
| `BACKUP_DIR` | 仓库根目录的 `backups/` | 宿主机手工运行 backup.sh 的输出位置 |
| `CONTENT_SITES_DIR` | `content/sites` | 备份程序读取的站点内容目录 |
| `KEEP_DAILY` / `KEEP_WEEKLY` | 14 / 4 | 最近保留份数与另保留每周一份的周数，不能同时为 0 |

## Download Gateway（Go）

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `GATEWAY_DATABASE_URL` | `file:./data/cncopy.db` | 控制库连接，扣次和事件需要写权限，与 `DATABASE_URL` 同机共享 |
| `CACHE_ROOT` | `/var/cache/release-gateway` | 节点缓存根目录（可丢弃数据） |
| `CACHE_META_DB` | `/var/cache/release-gateway/cache.db` | 本节点 cache 元数据 SQLite 路径 |
| `GATEWAY_STRICT_INTEGRITY` | `false` | 所有 GET 在返回内容前校验整文件 SHA256。缺少有效摘要或无法预留校验空间时不发送文件 |
| `CACHE_PREWARM_ENABLED` | `false` | 空闲时按最近 24 小时下载量预热，按节点独立开启，每轮最多 3 个文件、合计 256 MiB |
| `CACHE_POLICY_CONFIG` | — | 缓存策略配置（JSON/YAML 路径或内联） |
| `TRUSTED_GITHUB_HOSTS` | `github.com,objects.githubusercontent.com,codeload.github.com,release-assets.githubusercontent.com` | 允许回源的可信 GitHub/CDN 域名（逗号分隔） |
| `UPLOAD_ROOT` | `./data/uploads` | 手动上传资产根目录（admin 写、网关读，须同机） |
| `UPLOAD_MAX_BYTES` | `5368709120`（5 GiB） | 手动上传单文件大小上限（admin 消费） |
| `GEOIP_DB` | `./data/GeoLite2-Country.mmdb` | 国家/地区统计数据路径（空则禁用） |
| `GEOIP_CITY_DB` | `./data/GeoLite2-City.mmdb` | 城市分布统计数据路径（空则禁用） |
| `GEOIP_ASN_DB` | `./data/GeoLite2-ASN.mmdb` | 运营商/ASN 统计数据路径（空则禁用） |
| `GATEWAY_ORIGIN_IDLE_TIMEOUT` | `45s` | 单次等待上游正文数据的最长时间，使用正的 Go 时长，覆盖回源、Range 和预热 |
| `EVENT_QUEUE_SIZE` | `4096` | 每个网关节点持久统计队列的事件上限，重启后保持相同的 `NODE_ID` 以重放 |
| `EVENT_BATCH_SIZE` | `512` | 网关统计单批最大条数 |
| `EVENT_FLUSH_INTERVAL` | `1s` | 网关低流量时的统计写入间隔 |
| `GATEWAY_RETRY_PROXY_CIDRS` | 空 | 可为下载重试生成请求编号的直接代理 IP 或 CIDR，逗号分隔，详见 RUNBOOK |
| `GATEWAY_PORT` | `8080` | 下载端口 |
| `GATEWAY_MGMT_PORT` | `0` | 管理端口（0=禁用，单端口模式） |
| `GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS` | `false` | 本地开发放行 loopback/私有 IP 的 Download Host 校验 |
| `NODE_ID` | `gw-01` | 节点标识（指标上报） |
| `INTERNAL_TOKEN` | — | 内部 API 鉴权密钥（空则禁用 `/internal/*`） |
| `GATEWAY_MAX_CONCURRENT_DOWNLOADS` | `0` | 下载并发上限（0=不限，建议 200） |
| `GATEWAY_CPU_HIGH_THRESHOLD` | `80` | CPU 高水位阈值（%），超过后缩减并发 |
| `GATEWAY_CPU_LOW_THRESHOLD` | `60` | CPU 低水位阈值（%），低于后恢复并发 |
| `GATEWAY_CPU_THROTTLE_RATIO` | `0.5` | 超阈值时并发缩减比例 |
| `METRICS_REPORT_URL` | — | Web 的 `/api/router/metrics` 地址，空则不启用 HTTP 上报 |
| `GATEWAY_INTERNAL_TOKEN` | — | 网关与 Web 上报接口共用的 Bearer 密钥，未设置时回退到 `INTERNAL_TOKEN` |
| `NODE_SELF_REPORT` | `true` | 同机直写心跳/指标（跨机节点设 false 改用 HTTP 上报） |
| `NODE_ENDPOINT` | — | 代理可达地址，如 `gateway:8080`。留空保留后台地址，未配置地址的节点不参与路由 |

## 告警通知

| 变量 | 说明 |
|------|------|
| `ALERTMANAGER_WEBHOOK_TOKEN` | Alertmanager 桥接端点 Bearer 密钥，生产环境默认拒绝未配置密钥的请求 |

## 错误监控（Sentry，可选）

| 变量 | 说明 |
|------|------|
| `SENTRY_DSN` | 服务端 DSN（构建期自动加载 `sentry.server.config.ts`） |
| `NEXT_PUBLIC_SENTRY_DSN` | 浏览器端 DSN（需 `NEXT_PUBLIC_` 前缀才能进客户端 bundle） |
| `SENTRY_ORG` | Sourcemap 上传组织（缺一则关闭上传） |
| `SENTRY_PROJECT` | Sourcemap 上传项目 |
| `SENTRY_AUTH_TOKEN` | Sourcemap 上传鉴权 Token |
