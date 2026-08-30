# V1 开发完成报告

> 多站点中文软件分发平台 — 全部里程碑完成
> 基线日期: 2026-08-24
> 数据层: SQLite 单文件(本地与生产一致)

---

## 里程碑总览

| 里程碑 | 内容 | 状态 |
|--------|------|------|
| M1 | 工程骨架 + 数据层(pnpm/Turborepo/Drizzle/Next.js/Go) | ✅ |
| M2 | Project/Site/Host 管理 + Admin 鉴权 + 租户隔离 | ✅ |
| M3 | GitHub Release 元数据同步(条件请求/removal 状态机) | ✅ |
| M4 | 多站点公开 Site Engine(首页/下载/Release/安装/FAQ + SEO) | ✅ |
| M5 | Distribution + 重定向跟踪(GitHub/Pan 渠道 + 防开放重定向) | ✅ |
| M6 | 兑换码 + Download Ticket(事务扣减/并发不超发/限流) | ✅ |
| M7 | Go Download Gateway(高速直链/singleflight/partial/digest/Range) | ✅ |
| M8 | SEO / AI Search(robots/sitemap/llms.txt/JSON-LD) | ✅ |
| M9 | 广告投放 + 分析事件(viewable/click/rendered/Umami) | ✅ |
| M10 | 生产就绪(runbook/安全评审/备份/CI) | ✅ |
| M11 | SQLite 单文件生产化 + V1 上线收尾(去 PostgreSQL) | ✅ |

---

## M1 — 工程骨架 + 数据层

- pnpm workspace + Turborepo + ESLint + Prettier
- `packages/shared`: 状态枚举、错误码、结构化 JSON 日志、DTO
- `packages/db`: Drizzle schema(15 表 + 9 枚举 + 索引)、typed client、seed、migrate
- `apps/web` / `apps/admin`: Next.js 骨架 + `/api/health`
- `apps/download-gateway`: Go 健康骨架(`/healthz`、`/readyz`、结构化日志、优雅退出)
- `.env.example`、Docker Compose(core/download profiles)、GitHub Actions CI

## M2 — Project / Site / Host + Admin

- Admin 鉴权: HMAC-SHA256 会话 cookie + 恒定时间密码比较
- Host→site 解析: `normalizeHostname` + `resolveHost`(PRIMARY/ALIAS→301/DOWNLOAD/unknown 拒绝)
- Admin CRUD: Project/Site/Host 全 API + audit log
- 最小后台 UI: `/login` + 受保护仪表盘
- 单测: host 解析 13 用例全绿

## M3 — GitHub Release Metadata Sync

- `workers/github-sync`: 条件请求(ETag/Last-Modified) + Link 分页
- 只同步元数据,绝不下载二进制
- removal 状态机: ACTIVE → SUSPECTED_REMOVED → REMOVED
- draft/prerelease 正确分类

## M4 — 多站点公开 Site Engine

- 站点上下文解析: `resolveSiteByHost`(15s 进程内 TTL)
- 6 个公开页面: 首页/下载/Release 列表/详情/安装/FAQ
- 中文内容: 按 `content/sites/<slug>/site-content.json` SSR 读取
- SEO 元数据: title/description/canonical(PRIMARY Host)
- UI 组件: `SiteShell`、`AssetList`(文件名分类 + 下载按钮)
- 跨站隔离验证: `verify:m4`

## M5 — Distribution + Redirect Tracking

- GitHub/Pan 渠道重定向: `/go/github/{asset_id}`、`/go/pan/{distribution_id}`
- `isSafeHttpUrl`: 防开放重定向(仅 http/https、无 userinfo、拒绝危险协议)
- 渠道统计: `download_events`(channel 区分 github/pan)
- UI 展示: GitHub 可见性三态(PUBLIC/AUTH_REQUIRED/DISABLED)

## M6 — Redeem Code + Download Ticket

- 兑换码: CSPRNG 生成、HMAC 存储(DB 无明文)、scope 校验
- 事务扣减: 条件 UPDATE + `changes` 门闩,并发不超发
- Ticket: CSPRNG token、HMAC 签名、TTL 10min、max 16 请求
- 限流: per-IP+site 固定窗口
- CI 验收: `verify:m6` 13 项全绿

## M7 — Go Download Gateway

- 高速直链数据面: `GET/HEAD /d/{ticket}`
- 缓存 HIT: `http.ServeContent` 支持 206 Range
- 缓存 MISS: singleflight + streaming tee(client/partial/SHA256) + 原子提交
- 安全: 白名单域名 + HTTPS-only + IP 校验(防 SSRF)
- 指标: `/metrics` Prometheus 文本(active_downloads/cache_hit/bytes/digest)
- 故障测试: 10 项全绿(并发/partial/删缓存/断线/SSRF)

## M8 — SEO / AI Search

- `robots.txt`: 敏感路径(`/go/ /api/ /d/ /admin`)disallow,GPTBot 可配置
- `sitemap.xml`: 按站点枚举公开 release
- `llms.txt`: 站点级 AI 搜索引擎辅助说明
- JSON-LD: `WebSite` + `SoftwareApplication`(无编造数据)
- 所有页面 per-site title/description/canonical

## M9 — Analytics + Ads

- 广告 Slot: 7 个标准位(HOME_AFTER_HERO/DOWNLOAD_TOP/FOOTER_PROMO 等)
- 广告渲染: `AdUnit` 组件 + IntersectionObserver viewable(≥50% 可见 + ≥1s)
- 广告点击: `/go/ad/{placementId}` → 302(防开放重定向)
- 事件: rendered/viewable/click 语义分开;redeem_success/fail
- Umami: 多站独立 website_id 注入
- 验收: `verify:m9` 10 项全绿

## M10 — Production Readiness

- 结构化日志: JSON 格式,公共字段(timestamp/level/service/request_id/site_id)
- 安全评审: 11 项(SSRF/XSS/SQL注入/跨租户/Secret 管理等)
- 运维 Runbook: 12 场景(GitHub 429/release removed/cache 水位/gateway crash 等)
- V1 验收清单: 12 项成功标准 + 4 组专项验收
- 备份: 控制 DB + 中文内容(不备份 cache/partial)

## M11 — SQLite 单文件生产化

- 数据层统一为 SQLite 单文件,删除所有 PostgreSQL 依赖
- Go Gateway 删除 pgx/postgres 代码路径,仅保留 `modernc.org/sqlite`
- Docker Compose 重排: 删除 postgres 服务,改为 bind mount 共享 SQLite
- 在线备份: `better-sqlite3 .backup()`(保留 14 日快照 + 4 周快照)
- 安全头: nginx 统一注入 CSP/HSTS/X-Frame-Options
- 监控: Prometheus 抓取 + 告警规则模板

---

## V1 成功标准(全部通过)

| # | 标准 | 验收 |
|---|------|------|
| 1 | 多域名由同一套 Site Engine 服务 | ✅ |
| 2 | Host 稳定解析到正确 site_id,无默认回退 | ✅ |
| 3 | GitHub 同步只同步元数据,不预下载二进制 | ✅ |
| 4 | GitHub/网盘/兑换码高速直链三渠道 | ✅ |
| 5 | MISS 边回源、边发送、边写 partial、边算 digest | ✅ |
| 6 | 完整性通过后才 READY | ✅ |
| 7 | 同 cache key 并发 MISS 只有一个 owner fetch | ✅ |
| 8 | 兑换码次数创建 Ticket 时事务扣减 | ✅ |
| 9 | 删除 Download Cache 后可重建 | ✅ |
| 10 | SEO/AI Search、统计、广告、日志、监控为站点模板基础能力 | ✅ |
| 11 | 敏感路径不入搜索索引 | ✅ |
| 12 | 项目配置/内容/兑换码/统计跨租户隔离 | ✅ |

---

## 技术栈

| 层 | 技术 |
|----|------|
| 语言 | TypeScript(Next.js) + Go(Download Gateway) |
| 数据层 | SQLite(better-sqlite3 + modernc.org/sqlite) |
| ORM | Drizzle(typed schema + migrations) |
| 前端 | Next.js 16(App Router) + React 19 + Tailwind CSS |
| 构建 | pnpm + Turborepo |
| 部署 | Docker Compose(单节点 + bind mount) |
| CI | GitHub Actions(js/go/migration-smoke) |