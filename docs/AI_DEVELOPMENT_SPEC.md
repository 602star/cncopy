# 多站点中文软件分发平台 — AI 开发规格书

> **用途：** 本文件是 Codex、Claude Code、Cursor Agent 等 AI 开发代理的单一事实源（Single Source of Truth）。  
> **版本：** v1.1-ai  
> **基线日期：** 2026-08-16  
> **适用范围：** 已获授权的 GitHub / 境外软件项目中文站、Release 元数据同步、网盘分发、兑换码高速直链、SEO/AI Search、统计与广告运营。

## 0. AI 开发执行契约（必须先读）

### 0.1 不可擅自改变的架构决策

1. **多租户而不是一站一套代码。** 多个独立中文域名共享 Site Engine，通过 HTTP `Host` 解析 `site_id`；品牌、内容、SEO、项目映射按站点隔离。
2. **Release 文件不预同步、不永久保存。** GitHub 同步任务只持久化 Release / Asset 元数据。禁止 Cron 全量下载二进制。
3. **高速直链采用按需回源缓存。** 首次直链请求 Cache MISS 时，Download Gateway 从 GitHub 回源，必须做到“边传给首用户、边写临时文件、边计算完整性摘要”。成功后才原子提交为可命中缓存。
4. **缓存不是业务数据。** Download Node 的 Release 缓存可随时删除，节点磁盘损坏不影响业务正确性；下一次请求重新回源即可。
5. **Web 与 Download 职责分离。** Next.js 负责站点、SEO、后台和控制 API；Go Download Gateway 负责长连接、Range、GitHub streaming、缓存、下载字节统计。
6. **兑换码不等于 HTTP 请求次数。** `used_count` 在成功创建下载 Ticket 时原子增加；同一个短期 Ticket 允许有限 Range / 重试请求，不能因浏览器断点续传重复扣码。
7. **网盘是 Distribution 渠道。** 网盘文件由管理员手工上传；系统只维护“待上传 / ready / invalid”等状态、分享 URL、提取码和跳转统计，不创建所谓“网盘服务器”。
8. **下载网关禁止任意 URL 代理。** 客户端只能提交平台内 `asset_id` / Ticket；Gateway 必须从可信数据库解析 GitHub 上游，不接受用户自定义 URL，防止 SSRF / 开放代理。
9. **业务统计以服务端事件为准。** Umami/GA4 只能做页面/营销分析；兑换、直链字节数、Cache HIT/MISS、GitHub/网盘跳转、广告点击必须由服务端记录。
10. **SEO/AI Search 是模板基础能力。** 所有新站自动具备 canonical、robots、sitemap、JSON-LD、OpenGraph、IndexNow/百度提交能力以及可配置的 OAI-SearchBot / GPTBot 策略。
11. **广告从 V1 预留标准 Slot。** 不把广告 HTML 硬编码进页面；用 Slot + Campaign + Placement 统一控制外部广告和站内项目引流。
12. **新增项目必须是配置/后台操作。** 如果新增一个授权项目需要复制长期分叉代码，则视为架构失败。

### 0.2 V1 固定缓存基线

| 文件大小 | 基础 TTL | 首用户断开后的默认策略 |
| --- | ---: | --- |
| `<= 10 MB` | 7 天 | 继续完成回源和缓存 |
| `10–50 MB` | 3 天 | 按完成进度判断，默认达到 70% 可继续 |
| `50–200 MB` | 24 小时 | 默认取消回源并删除 partial |
| `> 200 MB` | 3 小时 | 取消回源并删除 partial |

磁盘水位默认：`70%` 开始清过期对象，`80%` 开始 LRU 淘汰，`90%` 紧急清理并可临时停止新缓存。TTL 与水位必须可配置，不能散落硬编码。

### 0.3 AI 实施顺序

AI 开发代理应按以下顺序实现，除非用户明确调整：

1. Monorepo / Docker / 环境变量 / CI 基础骨架。
2. SQLite schema、migration、seed、共享 enum/type。
3. Project / Site / Host resolution 与中央 Admin 最小 CRUD。
10. Umami + 服务端经营事件；广告 Slot/Campaign。
11. Health / structured logs / metrics / backup / runbook。
12. 根据本文件“V1 验收标准”逐项建立自动化或集成测试。

### 0.4 每次实现的完成定义（Definition of Done）

每个模块提交前至少满足：

- 能编译/构建；lint 与单元测试通过。
- 涉及数据库变更必须提供 migration，不允许仅改 ORM model。
- 新增环境变量必须同步 `.env.example`，禁止提交任何真实 Secret。
- 对外 API 必须有参数校验、明确错误码和基础速率限制策略。
- 下载/兑换并发路径必须使用事务或原子操作，不允许“先查后改”的竞态实现。
- 多租户查询必须显式带 `site_id` / `project_id` 边界，防止跨站数据泄露。
- 缓存 partial、失败回源、digest 不匹配均不得进入 READY。
- Analytics、广告统计、SEO 提交失败不得阻塞主页面与下载主链路。
- 新功能不得破坏本文件中的“非目标”和核心架构决策。

### 0.5 AI 交付物要求

仓库至少应最终包含：

```text
repo/
├─ apps/
│  ├─ web/                  # Next.js 多站点前台
│  ├─ admin/                # 中央后台 / Control API（也可后续合并到 web）
│  └─ download-gateway/     # Go 下载网关
│     ├─ cmd/gateway/       # 入口(main.go)
│     ├─ internal/gateway/  # 核心(server/缓存/下载/限流)
│     ├─ internal/repo/     # 控制库访问(DSN/只读 Repo)
│     └─ internal/contract/ # 跨语言契约常量
├─ contracts/               # TS/Go 跨语言契约(codegen 生成 enums/redeem/ticket)
├─ packages/
│  ├─ db/                   # schema / migrations / typed client(纯数据访问)
│  ├─ services/             # 核心业务逻辑(广告/兑换码/分发)
│  ├─ shared/               # enums/types/contracts(+ codegen 生成物)
│  ├─ config/               # 平台级环境变量配置
│  ├─ site-resolver/        # Host → site 权威解析
│  ├─ site-config/          # 多租户站点配置模型
│  ├─ site-bundle/          # 站点定义包 import/export
│  ├─ seo/
│  └─ ui/                   # 设计系统组件
├─ workers/
│  ├─ github-sync/
│  ├─ seo-submit/
│  └─ maintenance/
├─ content/sites/
├─ deploy/
│  ├─ docker-compose/
│  ├─ nginx/
│  └─ cloudflared/
├─ .env.example
├─ README.md
└─ AI_DEVELOPMENT_SPEC.md   # 本文件
```

> **优先级规则：** 用户最新明确指令 > 本文件 0 章的强制架构决策 > 本文件正文 > AI 自行推断。存在冲突时不要静默改架构，应在实现说明中指出冲突并采用更高优先级要求。

---

# 文档说明

本文档把多个授权项目统一抽象为一个“多站点软件分发平台”。目标不是建设社区、内容媒体或复杂会员 SaaS，而是用同一套核心代码快速生成多个独立中文站，并围绕 Release、网盘、付费直链兑换码、SEO/AI 搜索、访问统计和广告运营形成完整闭环。

> 核心定位：站点是“租户/展示层”，平台才是产品。新增项目应以后台配置为主，不应再复制并长期维护一套独立代码。

## 设计原则

- 授权优先：所有第三方软件均要求具备明确的翻译、展示、再分发或下载服务授权，并保留上游许可、版权和来源信息。

- 按需分发：服务器不提前同步、不永久保存 Release；首次直链请求才从 GitHub 回源，边传用户边落临时缓存。

- 缓存即缓存：Release 文件在下载节点磁盘上均为可丢弃数据，随时删除不影响业务正确性。

- 控制面集中：项目、站点、Release 元数据、网盘地址、兑换码、广告、SEO、统计和健康状态统一管理。

- 前台多租户：多个独立域名共享 Site Engine，但页面、品牌、SEO、文案和数据完全按站点隔离。

- 下载面独立：大文件流式传输不放在 Next.js 页面服务中，独立使用 Go Download Gateway。

- 业务统计服务端为准：PV 可用 Umami/GA4；兑换码、下载、缓存、网盘跳转、广告点击必须由服务端记录。

- 渐进扩展：V1 先保证单/双 Web 节点和一到多个缓存节点；后续再引入地域路由、共享缓存或更复杂调度。

## 非目标（V1 明确不做）

- 不做用户注册、密码找回、积分、论坛、评论、社区动态。

- 不做站内扫码支付、订单支付回调和复杂财务系统；兑换码与销售渠道解耦。

- 不做 Release 全量镜像仓库，不定时把所有上游文件提前下载到服务器。

- 不做实时抓取境外官网并在线机器翻译；内容导入/翻译后以结构化中文内容发布。

- 不为了 SEO 批量生成低价值文章；重点建设项目页、下载页、版本页、安装与常见问题。

# 目录

1. 业务目标与关键用户流程

2. 总体系统架构

3. 多站点与域名/反向代理设计

4. 服务与技术栈

5. 数据模型

6. GitHub Release 元数据同步

7. 下载网关与按需流式缓存

8. 兑换码与下载授权

9. 网盘人工分发工作流

10. SEO 与 AI Search

11. 访问统计与经营分析

12. 广告位与内部引流

13. 后台控制台

14. 安全、风控与隐私

15. 监控、日志与可观测性

16. 部署与多服务器规划

17. 运维与故障处理

18. V1/V2 路线图与验收标准

附录 A. 推荐配置

附录 B. API 清单

附录 C. 官方技术依据

# 1. 业务目标与关键用户流程

## 1.1 平台要解决的问题

平台用于承载多个已获授权、原站缺少中文体验的 GitHub/海外软件项目。每个项目拥有独立中文域名和品牌展示，但共享一套代码与后台。Release 数据来自 GitHub；用户可以选择官方 GitHub 下载、网盘下载或需要兑换码的高速直链。

| 能力 | 用户看到的功能 | 平台内部实现 |
| --- | --- | --- |
| 中文站 | 首页、特性、安装、FAQ、版本页 | Site Engine 按 Host 选择站点配置和中文内容 |
| Release | 最新版本、历史版本、平台/架构文件 | GitHub API 只同步元数据 |
| 官方下载 | 跳转 GitHub 原始下载 | /go/github/{asset} 服务端记录后 302 |
| 网盘 | 夸克/百度/阿里等入口 | 人工上传后在后台录入 URL/提取码 |
| 高速直链 | 输入兑换码后直接下载 | Go Gateway 验证 Ticket，GitHub MISS 回源 + 热缓存 |
| SEO/AI | 搜索引擎与 AI 可理解的页面 | SSR/SSG、Schema、Sitemap、robots、搜索平台提交 |
| 统计 | 访问、渠道、下载、转化、广告 | Umami + Search Console + 服务端事件 |
| 广告/引流 | Banner、推荐项目、合作链接 | 统一 Ad Slot/Campaign Engine |

## 1.2 用户下载主流程

```text
用户访问 project-a.cn/download
        |
        +--> 官方下载 ----> /go/github/{asset_id} ----302----> GitHub
        |
        +--> 网盘下载 ----> /go/pan/{distribution_id} --302--> 网盘分享页
        |
        +--> 高速直链 ----> 输入兑换码
                              |
                              v
                        创建 Download Ticket
                              |
                              v
                       dl.project-a.cn/d/{token}
                              |
                       Download Gateway
                         /          \
                    Cache HIT     Cache MISS
                       |              |
                    本地文件       GitHub 回源
                       |          边传 + 边缓存
                       +--------------+
                              |
                              v
                             用户
```

## 1.3 管理员主流程

1. 创建项目：录入项目名、GitHub owner/repo、官方站点、许可说明。

1. 创建站点：绑定中文域名、下载域名、Logo、主题、SEO 模板、中文内容。

1. 系统同步 GitHub Release 元数据，不下载 Release 文件。

1. 管理员按需手动把 Release 文件上传到网盘，并把分享 URL / 提取码录入 Distribution。

1. 批量生成兑换码，按销售渠道导出；网站本身不参与扫码支付。

1. 后台查看访问、搜索、渠道下载、兑换、缓存命中、广告表现和节点健康。

# 2. 总体系统架构

## 2.1 逻辑架构

```text
                              Internet
                                 |
                                 v
                        +----------------+
                        |   Cloudflare   |
                        | DNS/CDN/WAF    |
                        +--------+-------+
                                 |
             +-------------------+--------------------+
             |                                        |
             v                                        v
   `project-a.cn` / `project-b.cn`               dl.project-a.cn / ...
             |                                        |
             v                                        v
       +-------------+                         +---------------+
       | Site Engine |                         | Download      |
       | Next.js     |                         | Router/Gateway|
       +------+------+                         | Go            |
              |                                +-------+-------+
              |                                        |
              v                              +---------+---------+
      +---------------+                     |                   |
      | Control Plane |                     v                   v
      | API/Admin     |                Local Ephemeral       GitHub
      +-------+-------+                Cache (HIT)          (MISS)
              |
   +----------+-----------+------------------+
   |                      |                  |
   v                      v                  v
SQLite              GitHub Metadata       Umami / SEO
                    Sync Worker           Integrations
   |
   +--> Sites / Projects / Releases / Assets
   +--> Distributions (GitHub/Pan/Direct)
   +--> Redeem Codes / Tickets / Download Events
   +--> Ads / SEO / Health Metadata
```

> 架构边界：Web 服务负责页面与业务 API；Download Gateway 负责授权后的字节传输；GitHub 是 Release 文件的上游源；缓存节点磁盘不是持久存储。

## 2.2 控制面与数据面

| 层 | 职责 | 是否保存 Release 文件 |
| --- | --- | --- |
| 控制面 Control Plane | 站点/项目配置、Release 元数据、兑换码、分发渠道、广告、统计聚合 | 否 |
| 网站数据面 Site Engine | SSR/SSG 页面、SEO、用户浏览、跳转 API | 否 |
| 下载数据面 Download Gateway | 兑换授权、Range、流式回源、缓存、下载事件 | 仅临时缓存 |
| 网盘渠道 | 外部分发 | 由网盘服务保存 |
| GitHub | 官方 Release 源 | 上游官方保存 |

## 2.3 服务故障隔离

- 网站节点故障：可由第二 Web 节点接管；下载节点已拿到 Ticket 时仍可继续工作（取决于鉴权模式）。

- 下载节点磁盘损坏：只丢缓存，下一次请求重新 GitHub 回源。

- GitHub 临时不可达：已有缓存仍可继续提供直链；MISS 文件返回可重试错误并展示 GitHub/网盘备用线路。

- 网盘链接失效：只影响对应 Distribution，不影响 GitHub 和高速直链。

- Umami/统计故障：不阻塞页面和下载主链路，统计调用必须异步/失败可忽略。

# 3. 多站点与域名 / 反向代理设计

## 3.1 域名规范

| 用途 | 建议域名 | 说明 |
| --- | --- | --- |
| 中文主站 | project-a.cn | 唯一 canonical 主域名 |
| www | www.project-a.cn | 301 到主域名，避免重复索引 |
| 高速下载 | dl.project-a.cn | 兑换码和 Ticket 下载入口 |
| 中央后台 | admin.company-domain.com | 所有项目共用，不暴露在项目域名下 |
| 统计 | analytics.company-domain.com | 自托管 Umami，可仅管理员访问后台 |

## 3.2 Host 驱动多租户

所有中文主站可以指向同一个 Site Engine。应用读取 HTTP Host，并通过内存缓存/Redis/数据库解析到 site_id。站点级数据（品牌、内容、SEO、项目映射）随后全部基于 site_id 查询。

```text
GET /releases/v1.2.3
Host: project-a.cn

resolveSiteByHost("project-a.cn") -> site_id = 12
site_id=12 -> project_id=7
project_id=7 -> release tag=v1.2.3
render with Site 12 branding + Project 7 release data
```

## 3.3 Cloudflare / Origin 入口

推荐所有项目域名托管在 Cloudflare，公开 DNS 经 Cloudflare Proxy。源站可使用 Cloudflare Tunnel 或普通公网 HTTPS。若使用 Tunnel，源站无需向公网开放应用端口。多台 cloudflared replica 用于基本高可用；需要按节点健康和权重做真正流量调度时，使用独立 Tunnel + Load Balancer 或自建入口层。

| 阶段 | 入口方案 | 建议 |
| --- | --- | --- |
| V1 | Cloudflare -> Tunnel -> Nginx -> Web/Download | 部署简单，隐藏源站 IP |
| V1 HA | 同一 Tunnel 多 replica | 解决 connector/主机故障的基础冗余 |
| 规模化 | 独立 Tunnel/Origin + LB | 可做健康检查、地域/权重/故障转移 |

## 3.4 内部反向代理

```text
Cloudflare/Tunnel
      |
      v
    Nginx
      |
      +-- Host *.project-domain --> Site Engine :3456
      |
      +-- Host dl.*             --> Download Router/Gateway :3458
      |
      +-- Host admin.*          --> Admin/API :3457
      |
      +-- Host analytics.*      --> Umami :3002
```

Nginx/入口层只负责 TLS 终止后的反代、Host 保留、基础限流和健康检查，不承担站点业务判断。业务上的“这个 Host 属于哪个项目”由 Site Engine/Control Plane 统一解析。

## 3.5 Canonical 与域名规范化

- 每个站只选一个 canonical 主域，例如 project-a.cn；www 永久 301。

- HTTP 永久跳 HTTPS；路径尾斜杠策略保持一致。

- 下载域名 dl.* 全站 noindex，不进入 sitemap。

- 后台、API、Ticket、/go 跳转地址不作为 SEO 页面。

- 站点切换域名时提供 301 迁移表，并更新 canonical、sitemap、Search Console/百度验证。

# 4. 服务划分与推荐技术栈

| 组件 | 推荐技术 | 原因 |
| --- | --- | --- |
| Site Engine | Next.js + TypeScript | SSR/SSG/ISR、SEO、模板化多站点、开发效率高 |
| Admin/Control API | Next.js API 或独立 Node 服务 | 业务 CRUD 与前台共享类型/校验 |
| Download Gateway | Go | HTTP streaming、Range、并发、连接管理、低内存开销 |
| 数据库 | SQLite | 中心业务数据、事务、索引、单文件部署、本地与生产一致 |
| 临时缓存元数据 | 节点本地 SQLite 或嵌入式 KV | 丢失可重建，避免主库承担高频 cache touch |
| 队列/锁（可选） | Redis | 多 Worker 锁、任务队列、singleflight 跨进程协调 |
| Web Analytics | Umami（默认） | 轻量、自托管、多个站统一管理、自定义事件 |
| 搜索表现 | Google Search Console / Bing / 百度 | 搜索流量与索引监控 |
| 边缘 | Cloudflare | DNS/CDN/WAF/Tunnel/Rate Limit 等 |

## 4.1 为什么 Download Gateway 独立使用 Go

- 高速直链属于长连接、高字节流、Range 和上游连接管理问题，与网页渲染生命周期不同。

- Go 可以用流式 Reader/Writer + io.MultiWriter/TeeReader 直接把上游字节同步写给客户端、磁盘和 Hash。

- 下载节点可以独立水平扩展和重启，不影响 Site Engine。

- 后续要做 per-node bandwidth、LRU、singleflight、Range、限速时更自然。

## 4.2 单体仓库建议

```text
repo/
├─ apps/
│  ├─ web/               # Next.js 多站点前台
│  ├─ admin/             # 中央后台（可与 web 同应用）
│  └─ download-gateway/  # Go(入口 cmd/gateway + internal/{gateway,repo,contract})
├─ contracts/            # TS/Go 跨语言契约(codegen 生成 enums/redeem/ticket)
├─ packages/
│  ├─ db/                # schema / migrations / typed client(纯数据访问)
│  ├─ services/          # 核心业务逻辑(广告/兑换码/分发)
│  ├─ shared/            # enums/types(+ codegen 生成物)
│  ├─ config/            # 平台级环境变量配置
│  ├─ site-resolver/     # Host → site 权威解析
│  ├─ site-config/       # 多租户配置模型(含 Umami 分析)
│  ├─ site-bundle/       # 站点定义包 import/export
│  ├─ seo/               # metadata/schema/sitemap
│  └─ ui/                # 设计系统组件
├─ workers/
│  ├─ github-sync/
│  ├─ seo-submit/
│  └─ maintenance/
├─ content/
│  └─ sites/{site-key}/
└─ deploy/
   ├─ docker-compose/
   ├─ nginx/
   └─ cloudflared/
```

# 5. 数据模型

## 5.1 核心实体关系

```text
Project 1 ---- N Site
Project 1 ---- N Release
Release 1 ---- N ReleaseAsset
ReleaseAsset 1 ---- N AssetDistribution

Site 1 ---- N RedeemCode
RedeemCode 1 ---- N RedeemGrant (optional scope)
RedeemCode 1 ---- N DownloadTicket
DownloadTicket N ---- 1 ReleaseAsset

Site 1 ---- N AdCampaign / AdPlacement
Site 1 ---- N Analytics/DownloadEvent
```

## 5.2 projects

| 字段 | 类型/示例 | 说明 |
| --- | --- | --- |
| id | bigint | 主键 |
| key | text: codex | 内部唯一短标识 |
| name | text | 上游项目名 |
| github_owner | text | GitHub owner |
| github_repo | text | GitHub repo |
| official_url | text | 官方站点 |
| license_name | text | 许可/授权标识 |
| authorization_note | text | 内部授权说明，不必前台公开 |
| status | enum | active / paused / archived |
| created_at / updated_at | timestamptz | 审计时间 |

## 5.3 sites

| 字段 | 示例 | 说明 |
| --- | --- | --- |
| id | 12 | 站点 ID |
| project_id | 7 | 对应项目 |
| domain | project-a.cn | canonical 主域 |
| www_domain | www.project-a.cn | 重定向域 |
| download_domain | dl.project-a.cn | 高速下载域 |
| name_zh | Project A 中文版 | 中文显示名 |
| logo_url | /brand/... | 站点 Logo |
| theme_json | JSONB | 颜色、按钮、Hero 布局等 |
| seo_json | JSONB | Title 模板、Description、Schema 配置 |
| analytics_json | JSONB | Umami/GA4 开关 |
| status | active | 站点状态 |

## 5.4 releases / release_assets

| 表 | 关键字段 | 说明 |
| --- | --- | --- |
| releases | github_release_id, tag, name, body, published_at, prerelease, draft, status | 只保存 Release 元数据和中文处理结果 |
| release_assets | github_asset_id, name, size, content_type, digest, browser_download_url, created_at, updated_at | 下载网关需要的源信息；不保存文件本体 |

## 5.5 asset_distributions

同一个 Release Asset 可以同时拥有多条分发渠道。GitHub 渠道由同步任务自动维护；网盘渠道由人工填写；Direct 渠道表示允许走兑换码高速下载，但不存实际静态 URL。

| 字段 | 说明 |
| --- | --- |
| asset_id | 对应 Release Asset |
| type | github / quark / baidu / aliyun / direct / custom |
| url | GitHub/网盘/自定义渠道 URL；direct 可为空 |
| access_code | 网盘提取码，可加密保存 |
| status | pending / ready / invalid / disabled |
| sort_order | 前台展示顺序 |
| operator_note | 人工上传备注 |
| verified_at | 最近一次人工/自动校验时间 |

## 5.6 redeem_codes

| 字段 | 说明 |
| --- | --- |
| id | 主键 |
| site_id | 默认绑定站点；若未来跨站套餐可扩展 tenant_scope |
| code_hash | 兑换码只保存安全 Hash，不明文持久化 |
| code_prefix | 显示/定位用前几位，不泄露完整码 |
| max_uses | 领取 Ticket 最大次数；NULL 可表示不限 |
| used_count | 原子计数 |
| valid_from | 生效时间 |
| expires_at | 过期时间 |
| scope_type | site / release / asset / product |
| scope_id | 对应授权对象 |
| enabled | 可人工禁用 |
| batch_id | 批次，便于销售渠道管理 |
| created_at | 创建时间 |

## 5.7 download_tickets / download_events

| 表 | 关键字段 | 设计重点 |
| --- | --- | --- |
| download_tickets | token_hash, code_id, site_id, asset_id, expires_at, consumed_at, max_requests | 短期下载能力凭证；Ticket 与兑换码分离 |
| download_events | site_id, asset_id, channel, code_id, ticket_id, cache_status, bytes_sent, country, referrer, ip_hash, created_at | 真实经营数据，以服务端为准 |

## 5.8 ads

| 表 | 字段摘要 |
| --- | --- |
| ad_slots | slot_key, name, allowed_formats, reserved_height, enabled |
| ad_campaigns | name, type, target_url, creative, start/end, priority, weight, enabled |
| ad_placements | campaign_id, site_id, slot_key, page_rule, device_rule |
| ad_events | campaign_id, site_id, slot_key, impression/click, referrer, created_at |

# 6. GitHub Release 元数据同步

## 6.1 同步原则

> 关键规则：同步任务只获取 Releases 和 Release Assets 元数据，不提前下载任何 Release 二进制。

1. Cron 按项目轮询 GitHub Releases API；私有仓库或更高限额场景使用授权 Token。

1. Upsert Release：GitHub release id/tag 作为上游身份，保留 draft/prerelease 状态。

1. Upsert Asset：记录 github_asset_id、name、size、digest、browser_download_url、更新时间。

1. 对新/变更 Asset 创建或更新 GitHub Distribution；Direct Distribution 可按站点策略自动启用。

1. 创建“网盘待上传”任务，但不阻塞 Release 页面发布。

1. 触发 SEO URL 更新：sitemap lastmod、IndexNow/百度提交队列。

## 6.2 同步频率建议

| 项目状态 | 轮询频率 | 说明 |
| --- | --- | --- |
| 活跃项目 | 10–30 分钟 | Release 发布频繁；可按 API 额度调整 |
| 稳定项目 | 1–3 小时 | 减少无效请求 |
| 归档项目 | 每天 1 次或手动 | 仅防止上游状态变化 |

## 6.3 Release 状态映射

| 平台状态 | 来源/触发 | 前台策略 |
| --- | --- | --- |
| ACTIVE | 正常存在 | 可索引、可下载 |
| PRERELEASE | GitHub prerelease=true | 标注 Beta/Preview，不冒充稳定最新版 |
| DRAFT | GitHub draft=true | 默认前台不可见 |
| YANKED | 上游仍存在但人工标记不推荐 | 保留页面并提示 |
| REMOVED | 上游已删除/Asset 不存在 | 页面保留说明；下载禁用；必要时 410 |
| ARCHIVED | 长期历史版本 | 可保留 SEO，但降低展示优先级 |

## 6.4 上游变更与缓存失效

缓存 Key 必须包含稳定的 GitHub Asset 身份以及可用的内容摘要/更新时间。若 GitHub 同一 tag 下重新上传 Asset，系统应视为新内容并让旧缓存自然过期或立即标记不可命中。

```text
recommended_cache_key = SHA256(
  project_id + ":" + github_asset_id + ":" + (digest || updated_at || size)
)
```

# 7. 下载网关与按需流式缓存

## 7.1 核心定义

下载服务器不是镜像存储，而是 Read-Through Ephemeral Cache。没有用户请求时，Release 文件不会进入服务器；第一次高速直链请求触发 GitHub 回源，同时把上游字节流发送给用户并写入本地临时文件。完整成功并校验后，临时文件原子重命名为可命中的缓存对象。

## 7.2 MISS 数据路径

```text
Client
  |
  | GET /d/{ticket}
  v
Download Gateway
  |
  +-- validate ticket / scope / rate limit
  +-- lookup asset metadata
  +-- cache lookup -> MISS
  |
  +----> GitHub asset URL / API (follow 200 or 302)
            |
            v
        upstream stream
            |
      +-----+---------+----------+
      |               |          |
      v               v          v
   Client          *.part     SHA256/digest
   stream           file        calculator
      |               |          |
      +---------------+----------+
                      |
          success + size/hash verify
                      |
              atomic rename
                      |
                 CACHE READY
```

## 7.3 HIT 数据路径

```text
Client -> Gateway -> cache metadata READY & not expired
                  |
                  +--> open local cached file
                  +--> honor Range / If-Range when applicable
                  +--> stream 200 or 206
                  +--> update last_accessed_at / hit_count asynchronously
```

## 7.4 默认动态 TTL 规则

| 文件大小 | 基础 TTL | 断线后是否继续回源 | 建议 |
| --- | --- | --- | --- |
| ≤ 10 MB | 7 天 | 是 | 小文件保存成本低，适合长期热缓存 |
| 10–50 MB | 3 天 | 按进度判断 | 常见安装包/压缩包 |
| 50–200 MB | 24 小时 | 默认否 | 中等文件保持一天 |
| > 200 MB | 3 小时 | 否 | 只保留短期热点 |

> 可配置：TTL 必须放在后台/配置中心，不写死。后续可叠加 hit_count、last_access、磁盘压力等动态策略。

## 7.5 TTL 语义

- 基础 TTL 从“完整缓存成功”时间起计算，不是从第一次请求开始。

- 默认不因每次 HIT 自动续期，避免热门文件永远驻留；如需热点保留，可另加 hot-object policy。

- expires_at 到期后对象标记 STALE；下一次请求触发重新回源。

- 缓存可在 TTL 未到期时因磁盘压力提前淘汰，因为它不是业务数据。

## 7.6 磁盘水位与淘汰

| 磁盘占用 | 动作 |
| --- | --- |
| < 70% | 正常，仅清理过期对象和孤立 .part |
| 70–80% | 优先删除 STALE/过期对象 |
| 80–90% | 再按 LRU/低 hit_count 淘汰未过期对象 |
| > 90% | 紧急清理；大文件和最久未访问对象优先；必要时临时禁用新缓存，仅透传 |

## 7.7 Partial 文件与原子提交

```text
/var/cache/release-gateway/
├─ objects/ab/cd/<cache-key>
├─ partial/<cache-key>.<uuid>.part
└─ cache.db

规则：
1) MISS 只写 partial；
2) upstream 完整 EOF + size/digest 验证通过；
3) fsync（按需要）后 atomic rename 到 objects；
4) 再把 cache metadata 状态置 READY；
5) 任意异常只删除 partial，不可产生“半文件 HIT”。
```

## 7.8 Client 断开策略

| 情况 | 推荐策略 |
| --- | --- |
| ≤10MB，小文件已开始拉取 | 即使首个客户端断开也继续完成缓存 |
| 中等文件，已完成 >70% | 可继续完成，阈值可配置 |
| >200MB 或刚开始不久 | 立即 cancel upstream 并删除 partial |
| 磁盘进入高水位 | 停止“断线后继续”，优先释放资源 |

## 7.9 同一 Asset 并发 MISS（Singleflight）

必须避免多个用户同时导致同一文件被重复从 GitHub 拉取。节点内以 cache_key 为锁，只有一个 owner fetcher。V1 推荐“首个请求实时流式，后续同 key 请求等待短时间；缓存完成后直接 HIT”。V2 再考虑对正在增长的 partial 做多客户端 fan-out。

```text
A -> MISS -> owns fetch -> GitHub (1 upstream)
B -> same key -> WAIT
C -> same key -> WAIT

A completes cache READY
B/C -> HIT local cache
```

## 7.10 Range / 断点续传

- 完整缓存 HIT：必须正确支持 Accept-Ranges、206 Partial Content、Content-Range。

- MISS + 普通 GET：从 GitHub 完整回源，首用户边下边缓存。

- MISS + Range：V1 可选择“上游 Range 透传但不缓存”以简化正确性；或后台完整拉取建立缓存后再服务 Range。

- 多线程下载器可能产生多个 Range；兑换码次数不应简单按每个 HTTP Range 请求扣次数，而应按 Ticket/下载会话定义。

## 7.11 GitHub 回源失败处理

| 错误 | 行为 |
| --- | --- |
| 404/410 | 标记 Asset suspected_removed；触发快速元数据重同步；前台提示上游已移除 |
| 403/429 | 记录 rate-limit/upstream error；短暂退避；不污染缓存 |
| 5xx/timeout | 可重试 1–2 次（带抖动）；仍失败则返回备用 GitHub/网盘入口 |
| 连接中断 | partial 删除；若支持续拉可记录已完成 range，但 V1 不要求 |
| digest/size 不一致 | 绝不提交为 READY；报警并重新同步 Asset 元数据 |

## 7.12 多下载节点调度

多个缓存节点不应简单随机分配同一 Asset，否则会降低命中率。推荐使用 asset_id/cache_key 的一致性哈希，把同一对象稳定地路由到一个主缓存节点；节点不可用时再 failover 到下一个节点。

```text
Download Router
  hash(asset_id/cache_key)
      |
      +--> node-01 (primary)
      +--> node-02 (failover)
      +--> node-03 (failover)

缓存不做强一致复制：每个节点都可自行 GitHub 回源。
```

# 8. 兑换码与下载授权

## 8.1 核心原则

网站不实现扫码支付。兑换码是唯一的“下载权限产品”，其销售发生在外部渠道。站内只负责验证、消费和生成短期 Download Ticket。这样可以把淘宝/客服/代理/其他商城与技术系统解耦。

## 8.2 支持的授权模型

| 模型 | 示例 | 字段表达 |
| --- | --- | --- |
| 一次性 | 只能领取 1 次下载 Ticket | max_uses=1 |
| 多次 | 最多领取 5 次 | max_uses=5 |
| 时效 | 7 天内不限领取 | expires_at=+7d, max_uses=NULL |
| 次数 + 时效 | 7 天内最多 10 次 | expires_at=+7d, max_uses=10 |
| 范围限制 | 只下载某 Release/Asset | scope_type + scope_id |

## 8.3 兑换与 Ticket 状态机

```text
Redeem Code
  ACTIVE
    |
    | redeem request (transaction)
    | validate enabled/time/scope/used_count
    v
Create Ticket ---------------> Code remains ACTIVE (if quota remains)
    |
    +-- expires before use --> EXPIRED
    |
    +-- first valid download session --> CONSUMED / ACTIVE_SESSION

Code becomes INVALID when:
- enabled=false OR
- now > expires_at OR
- used_count >= max_uses
```

## 8.4 “一次下载”如何定义

> 必须明确：HTTP 大文件会有 Range、重试、浏览器恢复等请求，因此“次数”建议定义为“领取有效 Ticket/启动下载会话次数”，而不是每个 HTTP 请求次数。

建议每次兑换成功创建一个 5–15 分钟有效 Ticket。Ticket 在同一短窗口内允许有限数量的 Range/重试请求，以支持断点续传；兑换码 used_count 在 Ticket 创建事务中原子 +1。这样既能收费计次，又不会因浏览器自动重试多扣次数。

## 8.5 兑换码安全

- 完整兑换码只在生成时展示/导出一次；数据库持久化 code_hash。

- 码长度建议至少 96–128 bit 随机熵，展示时按 4–5 字符分组。

- redeem API 必须按 IP / code prefix / site 做速率限制，防暴力枚举。

- 错误提示避免区分“码不存在”与“码存在但未生效”等可枚举细节，可向正常用户展示统一友好状态。

- 批次 batch_id 关联销售渠道，支持整批禁用和效果统计。

# 9. 网盘人工分发工作流

## 9.1 为什么作为 Distribution 而不是服务器

网盘是外部分发渠道，不是平台计算节点。人工上传只影响“这条 Distribution 是否 ready”，不要求增加专用网盘服务器。

## 9.2 新 Release 任务流

```text
GitHub Sync detects new release/assets
        |
        v
Create distribution rows
  github = READY (automatic)
  direct = READY/ENABLED (policy)
  quark  = PENDING_MANUAL
  baidu  = PENDING_MANUAL
        |
        v
Admin Dashboard -> “待上传网盘”
        |
管理员人工上传文件到网盘
        |
录入 share_url + access_code
        |
可选：人工/自动 HEAD/可访问性校验
        |
        v
distribution = READY
```

## 9.3 网盘后台界面

| 列 | 内容 |
| --- | --- |
| 项目 / 版本 | Project A · v1.2.3 |
| Asset | windows-x64.zip · 28.4MB |
| GitHub | READY |
| Direct | READY |
| Quark | PENDING / READY / INVALID |
| Baidu | PENDING / READY / INVALID |
| 操作 | 填链接、提取码、复制文件名、标记完成、失效 |

## 9.4 跳转追踪

前台不要把 GitHub/网盘真实 URL 直接写到所有按钮上，而是统一经过 /go/{channel}/{id}。服务端记录 click 事件后 302 到目标 URL。该跳转接口必须 noindex、短响应、失败不影响目标访问。

# 10. SEO 与 AI Search 设计

## 10.1 SEO 页面边界

| 页面 | 索引 | 目的 |
| --- | --- | --- |
| / | 是 | 品牌 + 项目中文入口 |
| /download | 是 | 主要下载搜索意图 |
| /releases | 是 | 版本索引 |
| /releases/{tag} | 是 | 长期版本长尾 |
| /install | 是 | 安装教程 |
| /docs/* 或 /guide/* | 是 | 必要中文说明 |
| /faq | 是 | 常见问题 |
| /redeem | 否 | 业务流程页 |
| /d/* | 否 | 临时 Ticket |
| /go/* | 否 | 渠道跳转 |
| /api/* / admin/* | 否 | 系统接口/后台 |

## 10.2 页面 Title / Description 模板

```text
首页：
{project_zh} - 中文下载、安装与使用指南

下载页：
{project_name} 中文版下载 - Windows / macOS / Linux | {site_name}

Release：
{project_name} {version} 中文版下载 - 更新内容与官方 Release

安装：
{project_name} 安装教程 - Windows / macOS / Linux 中文指南
```

模板可按项目覆盖，但必须避免所有站点使用完全同质、机械替换的文案。授权站应尽量提供真正有用的中文说明、平台识别、安装差异、常见问题和上游来源说明。

## 10.3 技术 SEO 必做项

- 每个可索引页面有唯一 title、description、canonical。

- robots.txt 明确允许公开内容，禁止 /admin、/api、/redeem、/d、/go。

- 动态 sitemap.xml 包含首页、下载、安装、FAQ、Release；lastmod 来自真实更新时间。

- Open Graph / Twitter Card（或通用 social metadata）自动生成。

- BreadcrumbList；软件主页面可按 Google 支持范围使用 SoftwareApplication 等结构化数据，并确保标记内容页面可见。

- 404、410、301 语义正确；Release 移除不要全部软 404。

- 移动优先、Core Web Vitals、广告位预留高度避免 CLS。

- 站点 JS 不应成为读取核心正文的必要条件；主要内容服务器输出。

## 10.4 AI 搜索

Google 对生成式 AI 搜索的官方建议仍以传统 SEO 和高质量、可抓取内容为核心，不需要特殊“GEO hack”。因此平台重点是结构清晰、页面有真实中文价值、版本数据准确、来源透明。

- 允许需要的搜索机器人抓取公开内容。

- 对 OpenAI：可允许 OAI-SearchBot 用于 ChatGPT Search；GPTBot 是否允许应单独作为站点策略开关。

- 可生成 llms.txt 作为低成本兼容能力，但不把它作为 Google AI Search 的核心 ranking 手段。

- 重要实体（软件名、版本、平台、发布日期、官方来源）在正文和结构化数据中保持一致。

- Release 页面提供简明中文变更摘要，但保留官方原文来源链接，避免无来源的机器扩写。

## 10.5 搜索引擎提交

| 平台 | 集成 |
| --- | --- |
| Google | Search Console；Sitemap；监控索引、查询与 AI Search/搜索表现（按当前可用报告） |
| Bing/参与 IndexNow 的搜索引擎 | Release 新增/更新/删除时自动 IndexNow 提交 |
| 百度 | 百度搜索资源平台；Sitemap + 链接提交；新 Release 可进入提交队列 |
| OpenAI Search | robots 策略 + OAI-SearchBot；通过来源/UTM/referrer 统计引流 |

## 10.6 hreflang 与官方英文站

如果你获得官方配合，并且英文官网愿意 reciprocal 标注中文站，可跨域使用 hreflang。若没有上游 reciprocal 配合，不强求。中文授权站应默认自 canonical；不要把所有中文页 canonical 到英文官网，否则中文 URL 的独立索引价值可能被合并。

## 10.7 内容质量最低标准

- 首页至少说明：软件是什么、适用人群、关键能力、官方来源、中文站身份。

- 下载页必须准确识别 OS/arch、版本、文件大小和来源，避免误导性“破解版/官方中文版”措辞。

- Release 页应有中文变更摘要、官方 release notes 链接、Asset 清单。

- 安装页应真正解释中文用户常见问题，而不是简单翻译几行 README。

- 站点页脚展示授权/非官方或官方授权关系的准确表述、版权和上游链接。

# 11. 访问统计与经营分析

## 11.1 推荐组合

| 数据类型 | 工具/来源 | 是否业务真值 |
| --- | --- | --- |
| PV/UV/来源/设备/页面 | Umami（默认） | 否，运营趋势 |
| Google 搜索曝光/点击/查询 | Google Search Console | 搜索真值 |
| Bing/百度索引和搜索数据 | 对应站长平台 | 搜索真值 |
| GitHub/网盘按钮点击 | /go 服务端事件 | 是 |
| 高速直链、字节数、缓存状态 | Download Gateway | 是 |
| 兑换码成功/失败/批次 | Control Plane | 是 |
| 广告曝光/点击 | 自有 Ad Event | 是（按自定义口径） |
| GA4 | 可选，营销/广告生态需要时启用 | 辅助 |

## 11.2 为什么默认 Umami

Umami 适合多站点统一管理，脚本轻量，自托管并支持自定义事件、UTM、漏斗等。每个 site 对应一个 websiteId，中央后台可通过 Umami API 拉取汇总数据，也可以仅链接到 Umami 自身后台。

## 11.3 统一 Event Schema

| 事件 | 必要属性 |
| --- | --- |
| page_view | site_id, path, referrer |
| download_click | site_id, asset_id, channel |
| go_github | asset_id |
| go_pan | distribution_id, provider |
| redeem_attempt | site_id, result_code（不要记录明文兑换码） |
| ticket_created | asset_id, code_batch_id |
| download_started | node_id, asset_id, cache_status |
| download_completed | bytes_sent, duration_ms |
| download_failed | error_class, upstream_status |
| ad_impression | campaign_id, slot_key |
| ad_click | campaign_id, slot_key |
| outbound_official | target_type |

## 11.4 经营 Dashboard KPI

- 站点：PV/UV、搜索占比、Top Landing Pages、Top Release。

- 渠道：GitHub 点击、各网盘点击、Direct 高速下载、渠道占比。

- 兑换：批次发放量、有效量、成功次数、失败原因、转化率。

- 下载：总字节、成功率、P50/P95 首字节时间、P95 下载速率（可估算）。

- 缓存：HIT/MISS、Origin Bytes、Client Bytes、节省回源量、各 TTL 档命中率。

- 广告：Impression、Click、CTR、站点/位置/活动分组。

## 11.5 隐私与数据最小化

- 不要把完整兑换码、Ticket、下载 URL 写入 Analytics。

- IP 建议只在安全层短期保留原值；经营数据库使用带服务器 secret 的 IP hash / truncated IP。

- User-Agent 可解析后存设备/浏览器分类，原始 UA 设定有限保留周期。

- 下载日志与 Web Analytics 设定独立保留周期和清理任务。

# 12. 广告位与内部引流

## 12.1 广告系统目标

广告位必须从母版第一天预留，但不要求第一天接外部广告。它同时用于商业广告、联盟链接、自家其他授权项目互相引流、重要公告和渠道活动。

## 12.2 标准 Slot

| Slot Key | 典型位置 | 注意 |
| --- | --- | --- |
| HOME_AFTER_HERO | 首页 Hero 后 | 不抢主 CTA |
| HOME_BEFORE_DOWNLOAD | 首页下载模块前 | 适合合作 Banner |
| DOWNLOAD_TOP | 下载页信息卡后 | 高曝光但避免误导为下载按钮 |
| DOWNLOAD_AFTER_CHANNELS | 下载渠道模块后 | 适合引流 |
| RELEASE_AFTER_INFO | Release 基本信息后 | 中等曝光 |
| DOCS_SIDEBAR | 文档侧栏 | 仅桌面 |
| FOOTER_PROMO | 页脚前 | 内部推荐 |

## 12.3 Campaign 类型

| type | 用途 |
| --- | --- |
| internal | 站内/跨站项目引流 |
| image | 图片 Banner + target_url |
| html | 经过白名单/消毒的有限 HTML |
| script | 谨慎启用第三方广告脚本，默认禁用 |
| affiliate | 联盟推广 |
| notice | 公告/服务通知 |

## 12.4 投放规则

- site_scope：全部站/指定站。

- page_rule：仅首页/下载页/Release/路径匹配。

- device_rule：mobile/desktop/all。

- start_at/end_at：活动时间窗。

- priority + weight：同一 Slot 多 Campaign 竞价/轮播的简单实现。

- frequency_cap（V2）：按匿名 session 限制重复曝光。

- 广告必须与“下载按钮”视觉明显区分，避免误导点击。

## 12.5 CLS 与 SEO

每个 Slot 在无广告时也保留可控的最小/固定容器策略，或者只在服务端确定有 Campaign 时输出占位。核心原则是不在页面加载后突然插入大 Banner 推动主要内容，从而恶化 CLS。

# 13. 中央后台控制台

## 13.1 菜单结构

```text
Dashboard
Sites
  - Domains
  - Branding / Content
  - SEO / Search Integrations
  - Analytics
Projects
Releases
  - Assets
  - GitHub Sync
Distribution
  - GitHub
  - Quark / Baidu / Aliyun / Custom
  - Pending Manual Uploads
Direct Download
  - Nodes
  - Cache
  - Traffic
Redeem Codes
  - Batches
  - Export
Analytics
Ads
System
  - Workers
  - Health
  - Audit Logs
  - Settings
```

## 13.2 Dashboard 首屏

| 模块 | 指标/操作 |
| --- | --- |
| 站点健康 | 域名、HTTPS、最新 Release、SEO、Analytics 状态 |
| 待办 | 待上传网盘、失效链接、GitHub 同步错误、节点磁盘告警 |
| 下载 | 今日 Direct、成功率、HIT、Origin Bytes |
| 兑换 | 今日成功、失败、活跃批次 |
| 广告 | 今日 Impression/Click/CTR |
| 搜索 | Top 站点搜索点击/索引异常（可通过外部平台查看或导入） |

## 13.3 新建站点向导

1. 选择/创建 Project，填写 GitHub owner/repo。

1. 填写主域、www、下载域。

1. 上传 Logo，选择主题预设。

1. 填写中文首页/安装/FAQ 的最小内容。

1. 配置 SEO 模板、canonical 和搜索机器人策略。

1. 选择允许的下载渠道和 Direct 缓存策略。

1. 生成 DNS/Tunnel 配置提示，完成域名解析。

1. 运行 Site Health Check，通过后发布。

## 13.4 Site Health Check

| 检查项 | 通过条件 |
| --- | --- |
| DNS/HTTPS | 主域、www、dl 域解析和证书正常 |
| Canonical | 所有公开页面指向正确主域 |
| robots | 公开页面允许，敏感路径禁止 |
| Sitemap | 可访问且 URL 都属于 canonical host |
| Metadata | Title/Description/OG 不为空 |
| Schema | 结构化数据可解析且与页面一致 |
| GitHub | 项目可读取，latest release 同步成功 |
| Downloads | GitHub 跳转、Direct Ticket、Range 基础测试通过 |
| Analytics | Umami website id/脚本正常 |
| Ads | Slot 渲染不引发明显布局跳动 |

# 14. 安全、风控与隐私

## 14.1 威胁模型

| 风险 | 防护 |
| --- | --- |
| 兑换码暴力枚举 | 高熵码、Hash 存储、rate limit、失败退避、WAF |
| Ticket 分享 | 短 TTL、scope asset、有限请求数、可选 IP/ASN 软绑定 |
| 恶意反复触发 MISS | per-IP/per-asset rate limit、singleflight、异常行为熔断 |
| 上游内容被替换 | digest/size 校验、Asset updated_at 变化触发新 cache key |
| 缓存投毒 | 只允许数据库已知 GitHub Asset 作为 upstream，不接受任意 URL proxy |
| SSRF | Gateway 不允许用户传 upstream URL；只按 asset_id 查受信元数据 |
| 广告 XSS | 默认 image/internal；HTML 严格 sanitize；script 类型需高级权限和 CSP |
| 后台入侵 | MFA/SSO（可选）、强密码、IP/Cloudflare Access、审计日志 |

## 14.2 Download Gateway 安全边界

- 客户端永远只传 Ticket/Asset 身份，不允许直接提交任意下载 URL。

- Gateway 从控制面或本地签名元数据获得 GitHub upstream，防 SSRF/open proxy。

- 限制最大可代理文件大小（例如 5GB/10GB 可配置），异常 Content-Length 直接拒绝或透传不缓存。

- 上游重定向必须限制到允许的 GitHub/官方资产域名集合，不能无限跟随任意域。

- 日志不得记录 Authorization、完整 code、完整 ticket query。

## 14.3 HTTP Security

- HSTS（确认所有子域 HTTPS 后再 includeSubDomains）。

- CSP：至少对广告脚本和第三方 Analytics 做明确 allowlist。

- X-Content-Type-Options: nosniff。

- Referrer-Policy 选择 strict-origin-when-cross-origin 或按运营需要配置。

- 下载响应 Content-Disposition filename 需要安全编码，避免 header injection。

- 后台 CSRF、SameSite Cookie、Origin 检查。

## 14.4 授权与站点身份

- 每个项目后台记录授权/许可依据和到期时间（如有），到期前告警。

- 站点页脚和 About 页面准确说明“官方授权中文站 / 非官方但经授权的中文分发站”等真实关系。

- 保留上游版权、许可证、官方 GitHub/官网链接；不要移除软件自身要求保留的通知文件。

# 15. 监控、日志与可观测性

## 15.1 三类健康指标

| 对象 | 关键指标 |
| --- | --- |
| Web/Site Engine | availability, 5xx, latency P95, SSR errors |
| GitHub Sync | last_success_at, API errors, rate limit remaining, release changes |
| Download Node | disk %, inode %, bandwidth, active connections, HIT ratio, origin errors, partial count |
| Database | connections, slow queries, disk, backup status |
| Umami | ingest health / DB health |

## 15.2 Download 指标

| 指标 | 说明 |
| --- | --- |
| cache_hit_ratio | HIT / (HIT + MISS) |
| origin_bytes | 从 GitHub 拉取的总字节 |
| client_bytes | 发给用户的总字节 |
| saved_origin_bytes | 可近似为 HIT 发送字节 |
| active_downloads | 当前连接 |
| upstream_ttfb_ms | GitHub 首字节 |
| client_ttfb_ms | 用户首字节 |
| download_success_rate | 完成/开始 |
| partial_orphan_count | 异常未清理临时文件数量 |

## 15.3 告警建议

| 条件 | 级别 | 动作 |
| --- | --- | --- |
| 下载节点 disk >80% | warning | 运行淘汰并通知 |
| disk >90% | critical | 激进清理/禁用新缓存 |
| GitHub origin error >10% 5min | warning | 降速回源、提示备用渠道 |
| Download 5xx >3% | critical | 节点摘除/切换 |
| GitHub sync 超过 2×计划周期未成功 | warning | 检查 API/Token |
| Postgres backup 失败 | critical | 立即处理 |

## 15.4 日志分层

- 应用日志：结构化 JSON，包含 request_id/site_id/project_id。

- 下载日志：不写完整 Ticket/Code；记录 ticket_id/hash 前缀、asset_id、cache_status、bytes。

- 审计日志：管理员创建兑换码、修改分发 URL、禁用站点、修改广告等关键操作。

- 访问日志：Cloudflare/Nginx 保留期与隐私策略明确；不把 query 中敏感 token 长期保留。

# 16. 部署与多服务器规划

## 16.1 V1 推荐部署

```text
Server WEB-01
- Nginx / cloudflared
- Next.js Site + Admin/API
- GitHub Sync Worker
- SQLite (bind mount 共享单文件)
- Umami (可同机或独立)

Server DL-01
- cloudflared/Nginx (optional)
- Go Download Gateway
- 300GB~1TB NVMe temporary cache

可选 WEB-02 / DL-02：用于 HA 或不同网络线路。
```

## 16.2 为什么不是“一站一服务器”

站点层共享代码和计算资源，多租户只是在 Host 与 site_id 上隔离。真正需要水平扩展的是下载节点，因为其瓶颈是网络、连接和磁盘 I/O，而不是某个项目的页面数量。网盘手工上传是外部渠道工作流，同样不要求单独服务器。

## 16.3 扩容顺序

1. 先扩大下载节点磁盘/带宽，并增加 DL 节点。

1. 再增加 Web replica；Web 通常比下载轻得多。

1. 将 SQLite 单文件迁移至共享存储或增加 Web replica。

1. 需要精细流量调度时增加 Load Balancer/独立 Tunnel。

1. 多地域下载时引入 Download Router + consistent hash + health failover。

## 16.4 Download Node 资源重点

| 资源 | 优先级 | 说明 |
| --- | --- | --- |
| 网络带宽/流量 | 最高 | 决定直链体验和成本 |
| 磁盘/NVMe | 高 | 缓存命中和并发读取；不要求 RAID 持久性 |
| RAM | 中 | 连接缓冲、OS Page Cache；8–16GB 常见起点 |
| CPU | 较低 | 主要是 TLS、hash、HTTP；高并发时再扩 |

## 16.5 数据备份

| 数据 | 是否备份 | 说明 |
| --- | --- | --- |
| SQLite 控制库 | 必须 | 站点、兑换码、Distribution、业务事件的核心数据 |
| 中文内容仓库/对象 | 必须 | 可在 Git 中版本管理 |
| Download Cache | 不备份 | 可全部删除并重建 |
| *.part | 不备份 | 临时文件 |
| Umami DB | 建议 | 如果需要长期流量历史 |
| Nginx/cloudflared 配置 | 必须纳入 IaC/Git | 方便重建节点 |

# 17. 运维与故障处理

## 17.1 日常运维清单

- 查看“待上传网盘”队列。

- 检查 GitHub Sync 异常项目。

- 检查 Download 节点磁盘/带宽/HIT。

- 检查兑换码异常失败率和暴力尝试。

- 检查 Search Console/百度索引异常。

- 检查失效网盘 Distribution。

- 检查站点授权有效期/域名到期/证书状态。

## 17.2 常见故障 Runbook

| 故障 | 排查顺序 | 降级方案 |
| --- | --- | --- |
| GitHub 无法回源 | 确认 GitHub 状态/限额 -> Asset URL -> DNS/网络 | 已有 cache 继续；展示 GitHub/网盘备用 |
| DL 节点磁盘满 | 清 partial -> expired -> LRU -> 检查异常大文件 | 临时透传不缓存或摘除节点 |
| 兑换码大量失败 | 检查批次状态、时钟、used_count 事务、攻击流量 | 人工恢复批次/切限流策略 |
| 网盘链接失效 | 标记 INVALID，通知管理员 | 隐藏该渠道，保留其他渠道 |
| 某站 5xx | site_id 解析 -> 内容配置 -> DB -> Web 节点 | Cloudflare/LB 切备用 Web |

## 17.3 缓存清理任务

```text
每 5~10 分钟：
- 删除超过 partial_max_age 的 *.part
- 删除 expires_at < now 的对象（低压力可延迟）
- 更新 disk waterline
- 达到 80%：LRU 清理
- 达到 90%：强制清理 + alert

所有删除均只影响缓存，不需要同步回主数据库。
```

# 18. V1 / V2 路线图与验收标准

## 18.1 V1 必做

| 模块 | V1 范围 |
| --- | --- |
| 多站点 | Host -> site_id；独立品牌/域名/SEO/内容 |
| 项目/Release | GitHub 元数据同步、历史 Release、Asset 平台/架构识别 |
| 渠道 | GitHub + 手工网盘 + Direct |
| 兑换码 | 批量生成、次数/时效/范围、导出、禁用 |
| 下载 Gateway | Ticket、MISS streaming tee、完整缓存、动态 TTL、LRU、singleflight、HIT Range |
| SEO | SSR、canonical、sitemap、robots、Schema、IndexNow/百度队列、OAI bot 策略 |
| 统计 | Umami + 服务端下载/渠道/兑换事件 |
| 广告 | 标准 Slot + internal/image campaign + impression/click |
| 后台 | 站点、Release、网盘待办、兑换码、下载节点、广告、健康检查 |
| 运维 | 结构化日志、节点健康、磁盘告警、DB 备份 |

## 18.2 V2 可选

- 多地域 Download Router + consistent hash + 自动故障转移。

- 正在下载的 partial 多客户端 fan-out。

- 更智能的 TTL：hit_count + last_access + disk_pressure。

- 更多广告策略、频控、A/B。

- 跨站点统一经营数据仓库。

- 站点创建自动化：Cloudflare API / DNS / Tunnel 配置。

- 自动检测上游官网/README 内容变化并生成“待翻译更新”任务。

- 可选 GA4 / Google Ads 营销集成。

## 18.3 V1 验收标准

| 验收项 | 通过标准 |
| --- | --- |
| 新增站点 | 无需复制代码；后台新增配置 + 域名即可上线 |
| Release | 新 GitHub Release 在配置周期内出现在中文站，未提前下载二进制 |
| 首次直链 | MISS 时首用户无需等待完整缓存即可开始接收字节 |
| 缓存 | 下载完成后相同 Asset 在 TTL 内 HIT，不再请求 GitHub |
| 完整性 | partial/异常文件绝不成为 HIT；能校验 size/digest |
| 并发 | 同节点同 Asset 并发 MISS 只产生一个上游 fetch |
| 兑换 | 一次/多次/时效/组合规则事务正确；Range 重试不重复扣码 |
| 网盘 | 新 Asset 自动进入“待上传”，人工填 URL 后前台显示 |
| SEO | 公开页面 canonical/sitemap/robots/schema 正确，敏感路径 noindex |
| 统计 | 能区分 GitHub、网盘、Direct；Direct 有 HIT/MISS/bytes |
| 广告 | 后台可按站点和 Slot 上下线 Banner/内部引流 |
| 故障 | 删除整个 cache 目录后系统可自动恢复服务 |

# 附录 A. 推荐配置样例

## A.1 Site 配置

```yaml
site:
  key: project-a-cn
  project: project-a
  domain: project-a.cn
  www_domain: www.project-a.cn
  download_domain: dl.project-a.cn

  branding:
    name_zh: "Project A 中文站"
    logo: "/brand/project-a/logo.svg"

  seo:
    index: true
    allow_oai_searchbot: true
    allow_gptbot: false
    generate_llms_txt: true

  analytics:
    umami: true
    ga4: false

  ads:
    enabled: true

  download:
    github: true
    pan: true
    direct: true
```

## A.2 Cache Policy

```yaml
cache:
  max_object_size: 5GB
  partial_max_age: 2h
  low_watermark: 70
  high_watermark: 80
  emergency_watermark: 90

  rules:
    - max_size: 10MB
      ttl: 7d
      continue_on_disconnect: true
    - max_size: 50MB
      ttl: 3d
      continue_on_disconnect: progress>=70%
    - max_size: 200MB
      ttl: 24h
      continue_on_disconnect: false
    - max_size: unlimited
      ttl: 3h
      continue_on_disconnect: false

  range_on_miss: passthrough_no_cache
  singleflight_wait_timeout: 60s
```

## A.3 Redeem Policy

```yaml
redeem:
  ticket_ttl: 10m
  ticket_max_http_requests: 16   # 支持 Range/恢复，非兑换次数
  rate_limit:
    per_ip: 20/min
    failed_code: 5/min
  code_entropy_bits: 128
  store_plain_code: false
```

# 附录 B. API 清单（建议）

## B.1 Public

| Method | Path | 用途 |
| --- | --- | --- |
| GET | /api/site | 当前 Host 站点基础数据（可内部化） |
| GET | /api/releases | Release 列表 |
| GET | /api/releases/{tag} | Release 详情 |
| POST | /api/redeem | 兑换码 -> Ticket |
| GET | /go/github/{assetId} | 记录后跳 GitHub |
| GET | /go/pan/{distributionId} | 记录后跳网盘 |
| GET | https://dl.{domain}/d/{ticket} | 高速下载入口 |

## B.2 Admin

| Method | Path | 用途 |
| --- | --- | --- |
| POST | /admin/api/sites | 创建站点 |
| PATCH | /admin/api/sites/{id} | 站点配置 |
| POST | /admin/api/projects | 项目配置 |
| POST | /admin/api/projects/{id}/sync | 手动 GitHub 同步 |
| PATCH | /admin/api/distributions/{id} | 录入/修改网盘 |
| POST | /admin/api/redeem-batches | 批量生成兑换码 |
| POST | /admin/api/ads/campaigns | 创建广告活动 |
| GET | /admin/api/health | 聚合系统健康 |

## B.3 Download Gateway 内部接口

| 接口 | 说明 |
| --- | --- |
| GET /healthz | 节点进程健康 |
| GET /readyz | 磁盘/数据库/元数据依赖是否可服务 |
| GET /metrics | Prometheus 风格指标（可选） |
| POST /internal/cache/purge | 按 asset/cache key 清缓存，需内部认证 |
| POST /internal/drain | 节点进入 drain，不接新下载 |

# 附录 C. 技术依据与官方文档（截至 2026-08）

以下资料用于验证本文涉及的外部平台能力。具体接口、限制和计费可能变化，实施时应以届时官方文档为准。

- GitHub REST API - Release assets — Release Asset 的 browser_download_url；API 下载需处理 200/302 等行为。

- GitHub REST API - Releases — Release 元数据与资产列表。

- Cloudflare Tunnel — cloudflared 通过出站连接将源站接入 Cloudflare。

- Cloudflare Tunnel Routing — replica 与 Load Balancing 的角色差异。

- Google - Optimizing for generative AI features — Google 明确生成式 AI 搜索仍以 SEO 基础最佳实践为核心，并说明 llms.txt 非必要。

- Google - Structured Data — 结构化数据原则和 Search 支持。

- OpenAI - Publishers and Developers FAQ — OAI-SearchBot 与 ChatGPT Search 相关抓取/来源统计说明。

- Umami Docs — 自托管、隐私优先分析、自定义事件等。

- IndexNow Documentation — URL 新增/更新/删除的主动通知协议。

- Google Analytics - Automatically collected events — GA4 enhanced measurement 的 outbound/file download 等自动事件。

- 百度搜索资源平台 - 普通收录 — Sitemap 与链接提交帮助百度发现站点页面。

# 附录 D. 最终架构决策摘要

| 决策 | 结论 |
| --- | --- |
| 站点模型 | 多租户：一个 Site Engine 服务多个独立中文域名 |
| Release 文件 | 不预同步、不永久保存；仅 GitHub 元数据持久化 |
| 高速直链 | Go Gateway 首次 GitHub 回源边传边缓存；缓存可丢弃 |
| 缓存 TTL | 按文件大小动态；≤10MB 7d，>200MB 3h 为初始基线 |
| 多服务器 | 按角色扩容，不按网站扩容；Web 与 Download 节点分离 |
| 网盘 | Distribution 渠道，人工上传 + 后台录入 |
| 收费 | 兑换码，不耦合站内支付；一次/多次/时效/范围授权 |
| SEO/AI | SSR + canonical/sitemap/schema + 搜索平台 + OAI-SearchBot 策略；不迷信 GEO hack |
| 统计 | Umami 默认；服务端下载/兑换/广告事件为业务真值；GA4 可选 |
| 广告 | Slot + Campaign Engine，从 V1 预留 |
| 核心验收 | 新增项目应变成配置/后台操作，而不是复制一套长期分叉代码 |
