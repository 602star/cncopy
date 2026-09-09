# 多站点中文软件分发平台 — V1 实施规格与里程碑计划

> **文件定位：** 本文件用于 Codex、Claude Code、Cursor Agent 等 AI 开发代理执行 V1。  
> **文档角色：** `AI_DEVELOPMENT_SPEC.md` 定义系统总体架构；本文件定义 **V1 如何实施、按什么顺序实施、每阶段做到什么程度才算完成**。  
> **版本：** v1.2-plan  
> **基线日期：** 2026-08-16  
> **状态：** Ready for Implementation  
> **粒度：** 工程实施规格，不展开到每个函数的代码级设计。  
>
> **优先级：** 用户最新明确指令 > `AI_DEVELOPMENT_SPEC.md` 第 0 章不可变架构决策 > 本文件 > AI 自行推断。

---

# 0. AI 执行规则

## 0.1 规范语言

本文使用以下关键词：

- **MUST / 必须**：不得省略或自行改变。
- **MUST NOT / 禁止**：实现中不得出现。
- **SHOULD / 应当**：默认采用；只有明确技术理由时可偏离，并在变更说明中记录。
- **MAY / 可选**：不影响当前里程碑完成，可按实际需要实现。

AI 开发代理不得把 SHOULD 自动升级成复杂基础设施，也不得把 MAY 当作 V1 必做。

## 0.2 V1 总目标

用一套平台承载多个已获授权的软件中文站：

```text
project-a.cn
project-b.cn
project-c.cn
...
```

各站对访客表现为独立网站，但共享：

- Site Engine
- Admin / Control Plane
- SQLite (单文件)
- GitHub Release Metadata Sync
- Distribution Engine
- Redeem Code System
- Download Gateway
- SEO / AI Search 基础设施
- Analytics
- Ads
- Observability

新增授权项目最终必须成为：

```text
后台创建 Project
→ 创建 Site
→ 配置域名
→ 填写中文内容
→ Release 自动同步
→ 配置网盘
→ 上线
```

而不是：

```text
复制一套代码
→ 修改源码
→ 长期维护分叉项目
```

## 0.3 V1 成功标准

V1 发布前必须满足：

1. 多个独立域名由同一套 Site Engine 提供服务。
2. Host 可稳定解析到正确 `site_id`，不存在默认租户回退。
3. GitHub Release 同步只同步元数据，不预下载二进制。
4. 官方 GitHub、人工网盘、兑换码高速直链三个渠道均可使用。
5. 高速直链首次 MISS 时边回源、边发送首用户、边写 partial、边计算 digest。
6. 完整性通过后才允许 cache 进入 READY。
7. 同一 cache key 在一个 active cache node 上并发 MISS 只有一个 owner fetch。
8. 兑换码次数在创建 Ticket 时事务扣减，不按 Range 请求重复扣减。
9. 删除整个 Download Cache 后服务可继续工作并按需重建。
10. SEO / AI Search、统计、广告、日志、监控均为站点模板基础能力。
11. 敏感路径不会因为错误 robots 设计进入搜索索引。
12. 一个项目的任何配置、内容、兑换码、统计不可跨租户泄漏到另一项目。

---

# 1. 不可变架构约束

## 1.1 多租户

- MUST 使用一套核心代码承载多个站点。
- 公共站点通过 HTTP `Host` 解析 `site_id`。
- 所有租户业务查询 MUST 显式携带 `site_id` 和/或 `project_id`。
- MUST NOT 在未知 Host 时 fallback 到默认站点。
- 新增项目若必须复制长期分叉代码，视为架构失败。

## 1.2 Release 数据

- GitHub Worker MUST 只同步 Release / Asset 元数据。
- MUST NOT 定时全量下载 Release 二进制。
- MUST NOT 将服务器临时缓存定义成永久镜像仓库。
- Release 缓存必须随时可删除。

## 1.3 下载职责

- Next.js MUST NOT 承担 Release 大文件字节流服务。
- Go Download Gateway 负责 Ticket 验证、Range、GitHub upstream、streaming、partial cache、digest、cache HIT/MISS、字节统计。
- Site Engine / Admin 负责控制面，不负责文件字节转发。

## 1.4 兑换码

- `used_count` 表示成功创建 Download Ticket 的次数。
- HTTP 请求次数、Range 次数与兑换次数必须解耦。
- 同一个 Ticket 可在 TTL 内支持有限恢复 / Range。
- 兑换码明文只能在生成时显示或导出一次。
- 数据库中禁止长期保存完整明文兑换码。

## 1.5 网盘

网盘只是 Distribution：

```text
PENDING_UPLOAD
READY
INVALID
DISABLED
```

管理员人工上传后录入：share URL、access code、provider、note、status。系统不实现“网盘服务器”。

## 1.6 SSRF / Open Proxy

Download Gateway：

- 只接受平台签发的 Ticket。
- 由 Ticket 解析 `asset_id`。
- 由数据库解析受信 GitHub Asset。
- 禁止用户传入任意 upstream URL。
- GitHub redirect 必须通过允许规则校验。

## 1.7 Analytics

- Umami：页面访问和运营趋势。
- 服务端事件：下载、兑换、字节、Cache HIT/MISS、渠道跳转、广告点击等业务真值。
- Analytics 失败不能阻塞页面或下载。

## 1.8 SEO

每个新站 MUST 自动具备：SSR/可抓取 HTML、title/description、canonical、robots policy、sitemap、JSON-LD、OpenGraph/social metadata、IndexNow integration、百度提交队列、OAI-SearchBot/GPTBot 配置、`llms.txt`。

## 1.9 广告

V1 从第一天定义标准广告 Slot，页面禁止硬编码具体广告商内容。

---

# 2. 技术基线

## 2.1 推荐版本

| 层 | 选型 |
|---|---|
| JS Runtime | Node.js 24 LTS |
| Package Manager | pnpm |
| Monorepo | Turborepo |
| Web | Next.js + TypeScript |
| Admin | Next.js + TypeScript，独立 app |
| DB ORM / Migration Owner | Drizzle ORM + drizzle-kit |
| Database | SQLite (better-sqlite3) |
| Download Gateway | Go 1.26.x |
| Go DB Access | pgx + sqlc 或严格手写 SQL |
| Cache Metadata | SQLite |
| Analytics | Umami |
| Edge | Cloudflare |
| Origin Entry | cloudflared Tunnel + Nginx |
| Local Orchestration | Docker Compose |

**重要：**

- Drizzle 是 SQLite schema / migration 的唯一 owner。
- Go Gateway MUST NOT 创建第二套 migration 系统。
- Go Gateway 只消费已经存在的 SQLite schema。
- Go Gateway 使用专用数据库账号和最小权限。

## 2.2 Monorepo 结构

```text
repo/
├─ apps/
│  ├─ web/                   # 多站点公开前台
│  ├─ admin/                 # 中央控制后台
│  └─ download-gateway/      # Go module(入口 cmd/gateway + internal/{gateway,repo,contract})
├─ contracts/                # TS/Go 跨语言契约(codegen 生成 enums/redeem/ticket)
├─ packages/
│  ├─ db/                    # Drizzle schema + migration + typed client(纯数据访问)
│  ├─ services/              # 核心业务逻辑(广告/兑换码/分发)
│  ├─ shared/                # TS enums / DTO / contracts(+ codegen 生成物)
│  ├─ config/                # 平台级环境变量配置
│  ├─ site-resolver/         # Host → site 权威解析
│  ├─ site-config/           # 多租户配置模型(含 Umami 分析)
│  ├─ site-bundle/           # 站点定义包 import/export
│  ├─ seo/
│  └─ ui/
├─ workers/
│  ├─ github-sync/
│  ├─ seo-submit/
│  └─ maintenance/
├─ content/sites/
├─ deploy/
│  ├─ docker-compose/
│  ├─ nginx/
│  ├─ cloudflared/
│  └─ scripts/
├─ docs/runbooks/
├─ .env.example
├─ turbo.json
├─ pnpm-workspace.yaml
├─ Makefile / Taskfile
├─ README.md
├─ AI_DEVELOPMENT_SPEC.md
└─ V1_IMPLEMENTATION_PLAN.md
```

Go Gateway 可以由根目录 Makefile/Taskfile 或 Turbo wrapper 调用，但不得为了 monorepo 形式强制把 Go 包装成 Node package。

---

# 3. Host / Domain 模型

## 3.1 Host 类型

建议 `site_hosts`：

```text
id
site_id
hostname
host_type
is_canonical
enabled
created_at
```

`host_type`：

```text
PRIMARY
ALIAS
DOWNLOAD
```

平台级 Host 不放入租户 `site_hosts`：

```text
ADMIN
ANALYTICS
INTERNAL
```

示例：

```text
project-a.cn       PRIMARY   site=1 canonical=true
www.project-a.cn   ALIAS     site=1 canonical=false
dl.project-a.cn    DOWNLOAD  site=1 canonical=false

admin.company.com  平台固定配置，不属于 site=1
```

## 3.2 Host 标准化

收到请求后：

1. 去除合法端口。
2. hostname lowercase。
3. IDN 按统一格式处理。
4. 拒绝包含非法 Host 字符的请求。
5. 只匹配数据库中启用的 Host。
6. 未知 Host 返回 421 或 404。
7. 禁止 fallback 到第一个 Site。

## 3.3 解析边界

建议：

```text
resolvePublicSiteHost(host)
resolveDownloadHost(host)
```

不要设计万能 `resolveEverythingByHost()`。Admin / Analytics 使用独立 trusted host 配置。

---

# 4. Cache Policy 基线

## 4.1 TTL

```text
<= 10 MB       7 days
10–50 MB       3 days
50–200 MB      24 hours
> 200 MB       3 hours
```

全部配置化。

## 4.2 TTL 语义

TTL MUST 从对象进入 `READY` 的时间开始计算：

```text
ready_at = T0
expires_at = T0 + ttl
```

TTL 不是 sliding TTL。命中缓存只更新 `last_accessed_at`，仅用于 LRU，不延长 `expires_at`。

## 4.3 磁盘水位

```text
<70%     正常
>=70%    清理 expired
>=80%    LRU 淘汰可删除 READY
>=90%    紧急淘汰 + 可停止创建新缓存
```

缓存始终是 disposable 数据。

## 4.4 首用户断开

```text
<=10MB       继续完成回源
10–50MB      达到配置进度阈值（默认 70%）可继续，否则取消
50–200MB     默认取消
>200MB       取消
```

客户端连接不得天然拥有 upstream 生命周期。

正确模型：

```text
Fetch Owner
├─ upstream reader
├─ cache writer
├─ digest writer
└─ client sink (detachable)
```

客户端断开后由 Cache Policy 决定 continue 或 cancel upstream。

---

# 5. Download Cache 文件规则

建议目录：

```text
/cache/
├─ partial/
└─ objects/
```

## 5.1 Partial

创建：

```text
/cache/partial/<cache-key>.<random>.part
```

要求：

- 与 objects 必须在同一 filesystem。
- 下载未完整完成时永远是 PARTIAL。
- crash 后由 maintenance 清理 orphan partial。
- partial 永远不能作为 HIT。

## 5.2 READY 提交

只有满足：

```text
upstream EOF 正常
AND actual_size == expected_size
AND digest 合法（若上游提供）
```

才执行：

```text
fsync/close
→ atomic rename(partial, object)
→ metadata state=READY
```

## 5.3 Cache Key

不能只使用 URL。推荐：

```text
project_id
github_asset_id
digest OR fallback(updated_at + size)
```

上游 Asset 改变时自然生成新 cache key。

---

# 6. Range / Ticket 规则

## 6.1 Ticket

默认：

```text
TTL: 10 minutes
Scope: one site + one asset
```

Ticket request quota 只是滥用保护，不是兑换计费单位。

## 6.2 HTTP 语义

| 请求 | 行为 |
|---|---|
| HEAD | 返回元数据，不扣兑换次数，不应消耗普通请求配额 |
| GET 无 Range | 正常 HIT 或 MISS + cache |
| `Range: bytes=0-` | 可视为完整下载请求 |
| `Range: bytes=N-` 且 HIT | 本地 206 |
| `Range: bytes=N-` 且 MISS | 默认 upstream Range passthrough，**不创建完整缓存** |
| 无效 Range | 416 |
| 多 Range | V1 可拒绝复杂 multipart ranges，或按单范围能力限制 |

必须正确处理：`Accept-Ranges`、`Content-Length`、`Content-Range`、`ETag/Last-Modified`（适用时）、`Content-Disposition`、`Content-Type`。

## 6.3 Ticket 与兑换次数

```text
Redeem Code
   |
   | transaction
   v
Download Ticket created
   |
used_count += 1 exactly once
```

随后 GET / Range / retry / HEAD 不再次增加 `used_count`。

---

# 7. Singleflight 规则

## 7.1 V1 作用域

V1 默认只有一个 active cache ownership domain。最简单部署：

```text
1 active Download Gateway/cache node
```

可以有备用节点，但不要同时随机承接同一缓存空间的 MISS。

如果 V1 启用多个独立 active Download Node，则必须实现 consistent routing 或 distributed lease / lock；此时 Redis 不再是可选项。

## 7.2 Node 内 Singleflight

```text
A -> MISS -> OWNER -> GitHub
B -> MISS -> WAITER
C -> MISS -> WAITER
```

只有 A 允许创建 upstream fetch。

## 7.3 Wait Timeout

若 `singleflight_wait_timeout = 60s` 到期，B/C MUST NOT 开启第二个 upstream fetch。

V1 推荐：

```http
HTTP 503
Retry-After: 3
```

或业务状态 `CACHE_PREPARING`。V2 才实现正在增长 partial 的多客户端 fan-out。

---

# 8. Redeem Code 存储规则

## 8.1 明文生命周期

生成：

```text
secure random 128+ bits
→ human-friendly encode
→ normalize
```

第一次显示/导出完整码，之后后台只能看到 prefix、batch、usage、status、created_at，不能恢复完整明文。

## 8.2 Hash

推荐：

```text
code_hash = HMAC-SHA256(APP_CODE_PEPPER, normalized_code)
```

数据库：

```text
code_hash UNIQUE
code_prefix
```

`APP_CODE_PEPPER` 只存在 Secret Manager / environment，禁止提交 Git。

## 8.3 并发事务

兑换必须在单个事务内：

```text
lookup qualifying code
CHECK enabled
CHECK valid_from
CHECK expires_at
CHECK used_count < max_uses
CHECK scope
UPDATE used_count = used_count + 1
INSERT ticket
COMMIT
```

禁止“SELECT → 应用判断 → UPDATE”的竞态路径。

---

# 9. GitHub 同步规则

## 9.1 只同步 Metadata

保存 Release 与 Asset 元数据，包括：tag、name、body、published_at、draft、prerelease、asset name/size/content_type/digest/browser_download_url/created_at/updated_at。

禁止 Worker 下载 Release 二进制。

## 9.2 Sync State

每个 Project 保存：

```text
last_sync_at
next_sync_at
sync_status
consecutive_failures
last_error
github_etag
github_last_modified
```

优先使用 ETag / Last-Modified 条件请求。

## 9.3 周期

```text
ACTIVE project        15–30 min
STABLE project        1–3 h
ARCHIVED project      24 h
```

配置化，失败指数退避。

## 9.4 Upstream Removal

```text
ACTIVE
→ SUSPECTED_REMOVED
→ fast recheck
→ REMOVED
```

不要一次 404 就永久删除数据库记录。

---

# 10. Private GitHub Project

Distribution 增加：

```text
visibility:
  PUBLIC
  AUTH_REQUIRED
  DISABLED

source_auth_mode:
  NONE
  GITHUB_TOKEN
  GITHUB_APP
```

要求：

- GitHub Token 只存在服务器侧。
- Gateway 不向浏览器泄漏凭证。
- Private GitHub 项目的“官方下载”按钮不得默认假设用户拥有访问权限。
- 若终端用户无法访问官方 Asset，可只展示网盘 + Direct。

---

# 11. SEO 索引规则

## 11.1 可索引

```text
/
/download
/releases
/releases/*
/install
/faq
/docs/*
```

## 11.2 不索引

```text
dl.*
/redeem/*
/d/*
/go/*
/api/*
/admin/*
/internal/*
```

## 11.3 noindex 与 robots

不要认为 `robots.txt Disallow` 等于 `noindex`。

必须明确不进入索引的 HTTP endpoint 使用：

```text
X-Robots-Tag: noindex, nofollow, noarchive
```

HTML 页面可同时输出 robots meta。robots.txt 只作为抓取策略补充。

## 11.4 Sitemap

只放 canonical、公开、可索引 URL。`lastmod` 来自真实内容/Release 更新时间，不要每次请求写 `now()`。

---

# 12. Analytics 写入规则

Gateway 不能把 SQLite 当高频 chunk counter。禁止每发送一个 chunk 就 UPDATE。

推荐聚合：

```text
Download Session
├─ started_at
├─ request_count
├─ range_count
├─ bytes_sent
├─ origin_bytes
├─ cache_hit_bytes
├─ completed_at
└─ outcome
```

单请求结束、session 结束或批量 flush 时写业务库。统计失败必须 log/buffer 并继续下载。

---

# 13. Ads 事件

V1 区分：

```text
AD_RENDERED
AD_VIEWABLE
AD_CLICK
```

- AD_RENDERED：广告内容已输出。
- AD_VIEWABLE：前端 IntersectionObserver 达到可视阈值。
- AD_CLICK：服务端 redirect endpoint 记录。

广告 Slot 预留尺寸减少 CLS，并与官方下载/网盘下载/高速下载有明显视觉区分。

---

# 14. Go 与 SQLite 数据边界

## 14.1 Schema Owner

唯一 owner：

```text
packages/db (Drizzle)
```

所有 migration 位于 `packages/db/migrations`。Go Gateway 禁止维护第二套 migrations。

## 14.2 Gateway DB Role

数据访问权限：

```text
只读 `_query_only=1` 模式打开 SQLite 控制库
```

Gateway 只读消费控制库，禁止写入或修改 schema。

## 14.3 Cache SQLite

SQLite 只保存本节点 cache 状态：

```text
cache_key
asset_id
file_path
state
size
ready_at
expires_at
last_accessed_at
hit_count
```

SQLite 和 cache 都可丢失；严重不一致时允许清空 cache root 后重建。

---

# 15. 里程碑依赖

```text
M1 Engineering Foundation
        |
        v
M2 Tenant / Project Control Plane
        |
        v
M3 GitHub Metadata
        |
        v
M4 Public Site Engine
        |
        v
M5 Distribution
        |
        v
M6 Redeem / Ticket
        |
        v
M7 Download Data Plane
        |
        +--------------+
        |              |
        v              v
 M8 SEO/Search     M9 Analytics/Ads
        |              |
        +-------+------+
                |
                v
          M10 Production Readiness
```

M8 与 M9 可在 M7 核心稳定后并行。

---

# 16. M1 — 工程骨架 + 数据层

## 16.1 目标

建立可持续开发、测试、迁移和部署的工程基座。

## 16.2 必做

- Git repository。
- pnpm workspace。
- Turborepo。
- `apps/web`。
- `apps/admin`。
- Go module `apps/download-gateway`（入口 `cmd/gateway` + `internal/{gateway,repo,contract}`，完整数据面实现）。
- SQLite (better-sqlite3)。
- Drizzle Schema / Migration / Seed。
- `.env.example`。
- Docker Compose。
- CI。
- shared package。
- 基础结构化日志。

## 16.3 Docker Compose Profiles

```text
profile core:
  migrate
  web
  admin

profile download:
  gateway

profile analytics:
  umami
```

M1 只要求 `core` 稳定可运行，不要求后续模块在 M1 已经完整。

## 16.4 初始数据表

至少建立：projects、sites、site_hosts、releases、release_assets、asset_distributions、redeem_batches、redeem_codes、download_tickets、download_sessions/events、ad_slots、ad_campaigns、ad_placements、audit_logs。

部分业务字段可在对应里程碑继续 migration。

## 16.5 CI

至少：

```text
pnpm lint
pnpm typecheck
pnpm test
pnpm build

go test ./...
go vet ./...
go build ./...
```

Migration smoke test：empty DB → migrate → seed → app boot。

## 16.6 明确不做

不实现完整下载缓存、GitHub Sync、Umami 业务接入、广告投放、SEO submit。

## 16.7 验收

- [ ] clean clone 可按 README 启动。
- [ ] `.env.example` 完整。
- [ ] 无真实 Secret。
- [ ] migration 从空数据库成功。
- [ ] seed 一个 Project + Site。
- [ ] web/admin/gateway 均有 health endpoint。
- [ ] CI 全绿。

---

# 17. M2 — Project / Site / Host + Admin

## 17.1 目标

实现中央 Control Plane 的最小闭环。

## 17.2 Project

后台支持 create/update/disable/archive。

字段至少：

```text
name
slug
official_url
github_owner
github_repo
github_visibility
source_auth_mode
license_note
status
```

## 17.3 Site

字段至少：

```text
project_id
name
locale
brand_name
logo
theme
seo defaults
status
```

## 17.4 Host

支持 PRIMARY / ALIAS / DOWNLOAD：

- 一个 Site 只有一个 enabled canonical PRIMARY。
- hostname 全局唯一。
- DOWNLOAD Host 必须指向 Site。
- ALIAS 默认 301 到 PRIMARY。

## 17.5 Admin Auth / Audit

V1 可用强密码 session 或 Cloudflare Access，但后台不得匿名；所有 mutation 写 audit log。

## 17.6 Host Cache

V1 可用 in-memory TTL cache，不强制 Redis。Site/Host 更新时清本进程缓存；多 Web 节点用短 TTL 或后续 invalidation。

## 17.7 测试

覆盖 PRIMARY resolve、ALIAS redirect、DOWNLOAD resolve、unknown host、disabled host、case normalization、host with port、cross-site access attempt。

## 17.8 验收

- [ ] 后台创建 Project/Site。
- [ ] 绑定三个 Host 类型。
- [ ] 两个 Site 同时存在且不串数据。
- [ ] unknown Host 不 fallback。
- [ ] Admin Host 不被解析成租户。
- [ ] mutation 有 audit log。

---

# 18. M3 — GitHub Release Metadata Sync

## 18.1 目标

自动获取 Release 元数据，绝不预下载 Release 二进制。

## 18.2 Worker

`workers/github-sync` 可用 cron command 或 long-running scheduler；V1 不强制 Redis Queue。

## 18.3 Upsert

建议唯一性：

```text
releases(project_id, github_release_id)
release_assets(project_id, github_asset_id)
```

同步 Release/Asset 元数据。

## 18.4 Conditional Requests

保存 ETag / Last-Modified；304 时只更新 sync heartbeat，不进行无意义 upsert。

## 18.5 Distribution 自动生成

每个 Asset 自动维护 GitHub Distribution；Direct 按项目策略启用；PAN 创建待上传状态但不制造虚假 URL。

## 18.6 删除处理

一次缺失 → SUSPECTED_REMOVED；快速确认后 → REMOVED。保留历史页面并引导最新版。

## 18.7 验收

- [ ] Release/Asset 自动入库。
- [ ] 未发生二进制预下载。
- [ ] ETag/条件请求生效。
- [ ] draft/prerelease 正确。
- [ ] removal 不因单次失败误删。
- [ ] 私有仓凭证不泄漏。

---

# 19. M4 — 多站点公开 Site Engine

## 19.1 页面

V1：

```text
/
/download
/releases
/releases/[tag]
/install
/faq
```

`/docs/[...slug]` 可选，但不做复杂 CMS。

## 19.2 内容

中文内容放 `content/sites/<site-slug>/`，可统一采用 Markdown/MDX/结构化 JSON；禁止实时抓官网在线翻译。

## 19.3 SSR

SEO 核心正文必须服务端 HTML 可见，禁止主要内容完全依赖浏览器后续 fetch。

## 19.4 Asset 分类

允许 filename rule classifier + admin override，支持 Windows/macOS/Linux 与 x64/arm64/universal 等人工修正。

## 19.5 验收

- [ ] 两个 Host 展示不同品牌。
- [ ] 内容不跨站。
- [ ] Release 来自 M3。
- [ ] 无 JS 时核心信息仍存在。
- [ ] 404 使用当前站品牌。
- [ ] ALIAS 301 canonical Host。

---

# 20. M5 — Distribution + Redirect Tracking

## 20.1 Distribution

类型：GITHUB / PAN / DIRECT。PAN provider：QUARK / BAIDU / ALIYUN / OTHER。

Status：PENDING / READY / AUTH_REQUIRED / INVALID / DISABLED。

## 20.2 Redirect

```text
/go/github/{asset_id}
/go/pan/{distribution_id}
```

流程：validate → best-effort record event → 302 target。统计失败不得阻止 redirect。

## 20.3 安全

- target 来自 DB 已批准 Distribution。
- 禁止 `?url=` 任意跳转。
- PAN URL 保存时做 scheme/host 基础校验。
- 防开放重定向器。

## 20.4 SEO

所有 `/go/*` 返回 `X-Robots-Tag: noindex, nofollow, noarchive`，不进 sitemap。

## 20.5 验收

- [ ] GitHub/Pan redirect 正常。
- [ ] 统计区分 channel。
- [ ] 无任意 URL redirect。
- [ ] Pan 失效不影响其他 Distribution。
- [ ] 私有 GitHub 官方按钮语义正确。

---

# 21. M6 — Redeem Code + Download Ticket

## 21.1 Code 模型

统一用 `max_uses / valid_from / expires_at / scope_type / scope_id` 表达一次、多次、时效和组合规则。

Scope 支持 site / release / asset / product。

## 21.2 Batch

`redeem_batches` 保存 name、quantity、sales_channel、note、created_by、created_at，便于导出、禁用和渠道统计。

## 21.3 生成与存储

- CSPRNG。
- 128-bit+ 随机熵。
- human-friendly encoding。
- HMAC-SHA256。
- code_hash unique。
- prefix 用于后台搜索。
- 完整码只在生成时显示/CSV 导出一次。

## 21.4 Redeem API

```text
POST /api/redeem
site context
asset_id
code
```

事务：normalize → HMAC lookup → validate → atomic used_count +1 → create ticket → commit。

## 21.5 Rate Limit

至少按 IP、site、code hash/prefix、asset、failed attempts 限制。

## 21.6 并发测试

`max_uses=1` 时 100 concurrent redeem 必须 exactly 1 success；`max_uses=5` 必须 exactly 5 success。

## 21.7 验收

- [ ] DB 无完整 code 明文。
- [ ] 完整码只能一次导出。
- [ ] 并发不超发。
- [ ] Ticket TTL 正确。
- [ ] Range 不重复扣码。
- [ ] disabled/expired/wrong scope 正确失败。
- [ ] 暴力枚举限流。

---

# 22. M7 — Go Download Gateway

## 22.1 目标

实现高速直链数据面，这是 V1 风险最高里程碑。

## 22.2 入口

```text
GET /d/{ticket}
HEAD /d/{ticket}
```

禁止任何 `url/target/upstream` 客户端参数。

## 22.3 Ticket Validation

验证 token hash、expires、revoked、site、download host、asset scope、rate/request policy。Download Host 与 Ticket Site 不一致返回 403。

## 22.4 Asset Lookup

从受信数据库获取 github asset id、download identity、size、digest、updated_at、content type、filename、auth mode。

## 22.5 HIT

只有 `READY && file exists && !expired` 才 HIT。元数据 READY 但文件不存在时 invalidate → MISS。

## 22.6 MISS

```text
acquire singleflight(cache_key)
→ resolve trusted upstream
→ open partial
→ start upstream request
→ tee to client/cache/digest
```

Client sink 可 detach。

## 22.7 Commit

size/digest 检查成功后 close + atomic rename + metadata READY；任何异常绝不 READY。

## 22.8 Redirect 安全

限制最大跳转数、只允许 HTTPS、校验 GitHub/CDN 合法 host，禁止 localhost、RFC1918、link-local、任意域名。

## 22.9 Singleflight Timeout

waiter timeout 返回 503 + Retry-After（或 CACHE_PREPARING），禁止创建第二 owner fetch。

## 22.10 Range

按第 6 章；HIT 支持 206，MISS 非零 Range 默认 passthrough_no_cache，V1 不做 partial range cache。

## 22.11 Maintenance

每 5–10 分钟：清 orphan partial、expired、检查水位、LRU、reconcile obvious missing files。

## 22.12 Metrics

至少：active_downloads、active_origin_fetches、cache_hit/miss_total、cache_hit_bytes、origin_bytes、client_bytes、upstream_errors、digest_errors、partial_count、cache_disk_ratio、singleflight_waiters。

## 22.13 Health

`/healthz`、`/readyz`、`/metrics`。readyz 检查 cache root writable、SQLite usable、必要的控制 DB 连接和文件系统配置。

## 22.14 故障测试

必须覆盖 kill/restart、删除 SQLite、删除 cache、缓存文件损坏、digest mismatch、GitHub 429/5xx、同 asset 20 并发、waiter timeout、小/大文件 client disconnect。

## 22.15 验收

- [ ] 首用户缓存完成前收到字节。
- [ ] 同 key 只有一个 origin fetch。
- [ ] timeout 不创建第二 fetch。
- [ ] partial 永不 HIT。
- [ ] digest mismatch 永不 READY。
- [ ] HIT Range 正确。
- [ ] MISS Range 符合规格。
- [ ] 删除 cache 自动恢复。
- [ ] disconnect policy 生效。
- [ ] SSRF/open proxy 被阻断。

---

# 23. M8 — SEO / AI Search

## 23.1 Metadata

对 home/download/release-list/release-detail/install/faq 定义模板，并允许项目覆盖，避免机械同质文案。

## 23.2 Canonical

PRIMARY self canonical；ALIAS 301 PRIMARY；Release canonical 使用 Site PRIMARY Host。

## 23.3 robots / noindex

按第 11 章执行。dl/redeem/d/go/api/admin 不作为 SEO 页面。

## 23.4 Sitemap

只包含 canonical + public + indexable URL；lastmod 使用真实更新时间。

## 23.5 Schema

可使用 WebSite、Organization/SoftwareApplication（适用）、BreadcrumbList，必须与可见页面内容一致；禁止编造 rating/review/download count。

## 23.6 AI Search

站点级配置 `allow_oai_searchbot / allow_gptbot`，生成 robots；生成辅助 `llms.txt`，但不把它当排名依赖。

## 23.7 Submit Worker

site publish / release new/update/remove 进入 best-effort IndexNow/百度队列；失败 retry/backoff，不阻塞发布。

## 23.8 验收

- [ ] canonical 正确。
- [ ] Alias 301。
- [ ] sitemap 只含可索引 URL。
- [ ] 敏感路径 noindex。
- [ ] schema JSON 可解析且内容真实。
- [ ] submit 服务故障不影响站点。

---

# 24. M9 — Analytics + Ads

## 24.1 Umami

统一 Umami 管理多个网站；Site 保存 `umami_website_id`。Tracking script 不阻塞渲染。

## 24.2 Business Events

统一事件：REDIRECT_GITHUB、REDIRECT_PAN、REDEEM_SUCCESS/FAIL、DOWNLOAD_STARTED/COMPLETED/FAILED、CACHE_HIT/MISS、AD_RENDERED/VIEWABLE/CLICK。

## 24.3 Download Session

聚合 ticket_id、site_id、asset_id、cache_mode、request_count、range_count、client_bytes、origin_bytes、started_at、completed_at、outcome、ip_hash、country、user-agent class。禁止 per-chunk 写 SQLite。

## 24.4 Ads

V1 entity：ad_slots、ad_campaigns、ad_placements、ad_events。Campaign 只要求 INTERNAL / IMAGE，不默认开放任意 Script 广告。

标准 Slot：HOME_AFTER_HERO、HOME_BEFORE_DOWNLOAD、DOWNLOAD_TOP、DOWNLOAD_AFTER_CHANNELS、RELEASE_AFTER_INFO、RELEASE_SIDEBAR、FOOTER_PROMO。

## 24.5 验收

- [ ] Umami 多站可区分。
- [ ] GitHub/Pan/Direct 可区分。
- [ ] Direct 有 origin/client/cache byte 统计。
- [ ] Analytics DB 故障不导致 download fail。
- [ ] 广告可按 Site + Slot 上下线。
- [ ] Slot 不显著造成 CLS。
- [ ] rendered/viewable/click 语义分开。

---

# 25. M10 — Production Readiness + V1 Acceptance

## 25.1 Structured Logging

JSON log 公共字段：timestamp、level、service、request_id、site_id、project_id、release_id、asset_id、duration_ms、status。

禁止记录完整兑换码、完整 Ticket、Authorization、GitHub Token、Cookie secret、DB password。

## 25.2 Metrics / Alert

至少：web/admin/gateway 5xx、origin error ratio、GitHub 429、digest mismatch、disk 70/80/90、partial abnormal growth、DB errors、sync stalled、redeem failure spike。

## 25.3 Backup

必须备份 SQLite 控制库、中文内容/配置；不备份 cache objects、partial、cache SQLite。

## 25.4 Runbook

至少：GitHub rate limit、Release removed、Download disk >90%、cache corrupted、Gateway crash loop、SQLite unavailable、Host routing error、Redeem abuse、Pan invalid、SEO accidental noindex、Secret rotation、DB restore。

## 25.5 Security Review

检查 Host header injection、SSRF、open redirect、code brute force、ticket replay、SQL injection、XSS、Admin auth、cross-tenant、Secrets、rate limits、CORS、CSP。

## 25.6 发布验收

### Tenant
- [ ] Site A/B 数据隔离。
- [ ] Ticket 不可跨 Site。
- [ ] Unknown Host 拒绝。

### GitHub
- [ ] Sync 不下载 binary。
- [ ] 新 Release 入库。
- [ ] removal 二次确认。
- [ ] conditional sync。

### Redeem
- [ ] 并发不超发。
- [ ] expired/disabled/wrong scope。
- [ ] Range 不重复扣码。

### Download
- [ ] MISS 首字节实时。
- [ ] partial + atomic READY。
- [ ] HIT 不访问 GitHub。
- [ ] HIT 206。
- [ ] MISS 非零 Range 不污染完整 cache。
- [ ] singleflight 单 origin。
- [ ] waiter timeout 不开新 origin。
- [ ] digest fail 不 READY。
- [ ] 删除 cache 后重建。
- [ ] disconnect policy。

### Distribution
- [ ] GitHub/Pan 302。
- [ ] Direct Ticket。
- [ ] open redirect 拒绝。

### SEO
- [ ] canonical/sitemap/schema。
- [ ] sensitive URL noindex。
- [ ] alias 301。

### Analytics/Ads
- [ ] 三渠道统计。
- [ ] cache/client/origin bytes。
- [ ] analytics outage 不阻断。
- [ ] campaign/slot/viewable/click。

### Recovery
- [ ] DB backup restore。
- [ ] 删除 cache / SQLite 后恢复。
- [ ] orphan partial 清理。

---

# 26. 部署拓扑 — V1

## 26.1 推荐起步

```text
Cloudflare
   |
   +----------------------+
   |                      |
Main Site Hosts      Download Hosts
   |                      |
Tunnel/Nginx          Tunnel/Nginx
   |                      |
WEB-01                DL-01
   |                      |
   |                  Go Gateway
   |                  local NVMe cache
   |
Next.js Web
Next.js Admin
Workers
SQLite
Umami
```

SQLite 单文件部署，本地与生产一致。

## 26.2 V1 Download HA

不要一开始随机负载多个独立 cache node。

推荐：

```text
DL-01 active
DL-02 standby (optional)
```

故障切换后缓存 cold → GitHub on demand，这是可接受的。

## 26.3 V2

再考虑 Download Router、consistent hash、multi-region active-active、distributed leases、partial fan-out、smart TTL、shared analytics warehouse。

---

# 27. Cloudflare / Nginx Routing

```text
project-a.cn / project-b.cn
→ Site Engine

dl.project-a.cn / dl.project-b.cn
→ Download Gateway

admin.company.com
→ Admin

analytics.company.com
→ Umami
```

保持原 Host。Gateway 使用 Host 验证 Ticket Site。Admin 建议增加 Cloudflare Access 或 IP 限制之一。

---

# 28. 环境变量分类

## Web/Admin

```text
DATABASE_URL
SESSION_SECRET
APP_BASE_DOMAIN
ADMIN_HOST
ANALYTICS_HOST
GITHUB_APP_* / GITHUB_TOKEN_*
INDEXNOW_KEY
BAIDU_*
```

## Redeem

```text
REDEEM_CODE_PEPPER
TICKET_SIGNING_SECRET / TICKET_KEY
```

## Gateway

```text
GATEWAY_DATABASE_URL
CACHE_ROOT
CACHE_META_DB
CACHE_POLICY_CONFIG
TRUSTED_GITHUB_HOSTS
```

生产使用安全环境注入，不提交 Git。

---

# 29. 数据库索引最低要求

```text
site_hosts(hostname) UNIQUE
projects(github_owner, github_repo)
releases(project_id, github_release_id) UNIQUE
releases(project_id, published_at)
release_assets(project_id, github_asset_id) UNIQUE
release_assets(release_id)
asset_distributions(asset_id, type, provider)
redeem_codes(code_hash) UNIQUE
redeem_codes(site_id, enabled)
redeem_codes(batch_id)
download_tickets(token_hash) UNIQUE
download_tickets(expires_at)
download_tickets(asset_id)
download_sessions(site_id, created_at)
download_sessions(asset_id, created_at)
ad_placements(site_id, slot_key)
```

最终 migration 前以真实查询模式复核。

---

# 30. 状态枚举基线

```text
Project: ACTIVE / DISABLED / ARCHIVED
Site: DRAFT / ACTIVE / DISABLED
Release: ACTIVE / PRERELEASE / DRAFT / SUSPECTED_REMOVED / REMOVED / ARCHIVED
Distribution: PENDING / READY / AUTH_REQUIRED / INVALID / DISABLED
Cache: MISS / FETCHING / PARTIAL / READY / EXPIRED / INVALID
Ticket: ACTIVE / EXPIRED / REVOKED
```

不要求所有状态都必须物理存库，但业务语义应统一。

---

# 31. Error Model

API 使用稳定业务错误码，例如：

```text
INVALID_ARGUMENT
UNKNOWN_SITE
ASSET_NOT_FOUND
REDEEM_INVALID
REDEEM_EXPIRED
REDEEM_LIMIT_REACHED
REDEEM_SCOPE_MISMATCH
RATE_LIMITED
TICKET_INVALID
TICKET_EXPIRED
TICKET_REVOKED
CACHE_PREPARING
UPSTREAM_UNAVAILABLE
UPSTREAM_RATE_LIMITED
ASSET_INTEGRITY_FAILED
```

HTTP status 与业务 code 分离；用户显示友好中文，不泄露内部实现。

---

# 32. V1 明确非目标

不做：用户注册、密码、用户中心、积分、评论、论坛、社区、站内扫码支付、复杂订单财务、Release 全量镜像、定时 binary preload、实时抓官网翻译、低质量 SEO 批量文章、多地域 active-active 下载网络、partial 多客户端实时 fan-out、AI 智能 TTL、自动 Cloudflare 全流程建站、跨站复杂数据仓库、程序化竞价广告平台。

---

# 33. AI 每个里程碑提交要求

每完成一个 M：

1. 更新代码。
2. 增加 migration（如需）。
3. 更新 `.env.example`（如需）。
4. 更新 README。
5. 增加/更新自动化测试。
6. 运行 lint / typecheck / tests / build。
7. 输出 Implemented / Not Implemented / Known Limitations / Tests Run / Migration Added / Config Added。
8. 不得悄悄实现下一个里程碑的大型能力。
9. 不得因“最佳实践”自行引入 Kubernetes、Kafka、Elasticsearch 等 V1 无关系统。

---

# 34. AI 开发起始 Prompt

```text
完整阅读：
1. AI_DEVELOPMENT_SPEC.md
2. V1_IMPLEMENTATION_PLAN.md

二者构成本项目需求事实源。

先只实现 M1，不要一次性实现后续里程碑。

要求：
- 严格遵守不可变架构约束。
- 禁止提前下载 GitHub Release 二进制。
- 禁止创建第二套数据库 migration owner。
- 禁止为了扩展性提前引入 Kubernetes/Kafka 等复杂基础设施。
- 任何数据库变化必须提供 migration。
- 任何新环境变量必须更新 .env.example。
- 完成 M1 后运行全部 M1 要求的 lint/typecheck/test/build。
- 最后输出 M1 验收清单逐项结果、已知限制以及下一里程碑依赖。
```

后续每阶段只继续一个 M，并先重新读取该里程碑的范围和验收。

---

# 35. 发布门槛

只有 M1–M10 全部 PASS 才允许称为 V1。

以下问题属于 Release Blocker：

- 跨租户数据泄露。
- 兑换码并发超发。
- partial 被当完整缓存命中。
- digest mismatch 仍进入 READY。
- Gateway 可代理任意 URL。
- Ticket 可跨站使用。
- Singleflight timeout 开启重复 origin fetch。
- GitHub Worker 预下载 Release。
- 敏感 Ticket/Code/Authorization 写日志。
- Admin 未鉴权。
- 数据库无可恢复备份。
- 删除 Cache 后服务无法重建。
- `/d`、`/redeem` 等敏感 URL 被设计为可索引页面。

---

# 36. 最终 V1 架构结论

```text
                 Control Plane
                       |
        +--------------+---------------+
        |              |               |
     Projects         Sites         Releases
        |              |               |
        +--------------+---------------+
                       |
                 Distribution
             /         |          \
          GitHub      Pan        Direct
                                  |
                              Redeem Code
                                  |
                                Ticket
                                  |
                                  v
                         Download Gateway
                                  |
                         Cache HIT / MISS
                            /          \
                         Disk          GitHub
```

外层能力：SEO / AI Search、Analytics、Ads、Monitoring、Security。

最重要的系统性质：

> **Release binary 在平台中不是持久业务资产。GitHub 是上游真源；下载节点磁盘只是按需产生、按策略淘汰、随时可以删除的短期热缓存。**

该原则不得在后续实现中被悄悄改造成“自动 Release 镜像系统”。

---

# 37. 里程碑状态模板

```markdown
## Milestone Mx Status

Status: IN_PROGRESS | BLOCKED | DONE

### Implemented
- ...

### Acceptance
- [ ] ...

### Tests
- unit:
- integration:
- build:

### DB migrations
- ...

### New config/env
- ...

### Known limitations
- ...

### Deferred to next milestone
- ...
```

---

**End of V1 Implementation Plan**
