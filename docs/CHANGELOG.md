# 变更日志

> 按时间倒序，主题分组。完整提交历史见 `git log`。
> 正式发布版本以 Git 标签为准，工作区包版本独立管理。

## 待发布

- 下载巡检改为检查前台默认版本的文件、公开 GitHub 下载链接和网关，项目网盘另列。项目授权在 30 天、7 天、1 天及过期时告警。
- 账号页可定位下载码对应的版本和文件，显示近期直链领取记录。后台单码查询和批次页可核验解绑或换绑。
- 登录与版本提醒可分开控制。后台新增「反馈与运营」，可定位下载异常、记录处理经过、查看投递、恢复退信停发、安排补发和查看搜索转化。
- 软件总览增加分类与七日热度，下载页和教程页展示相关软件。
- 版本支持按项目审核、延时发布和单独定时。归档版本在同步时保持隐藏。下载页缺包时回退到可用稳定版，支持版本问题公告、本地 SHA-256 校验和按系统订阅。
- 「批量运营与 SEO」支持草稿建站、批量调整公告、SEO、广告和下载渠道，提供内容诊断与昨日汇总。可在设置中开启日报邮件。
- 涉及迁移 `0032_operations`、`0033_publication`。升级步骤、统计范围和巡检限制见[运营说明](OPERATIONS.md)。

## v0.0.4 · 2026-12-15

- 前台新增本站邮箱验证码登录、个人下载码绑定、稳定版邮件提醒与退订。保留游客下载，打开邮件中的版本页不扣次数。
- 首页增加搜索入口，搜索页汇总公开软件、标签、最新稳定版与教程。目录默认只展示本站。
- 后台支持统一维护项目分组和标签，按分类查找项目和站点，查看邮箱账号、订阅及绑码人数。
- 开发启动时自动补齐 SQLite 迁移。一键脚本仅在首次建库时写入演示数据。
- 从 v0.0.3 升级前请备份控制库。此版本包含迁移 `0029` 至 `0031`。用户邮件默认关闭，详见[单站邮箱登录与版本提醒](MEMBER_EMAIL.md)。

## 2026-12-09

- **统计与转化**：统计页支持起止日期，统一上海时区和站点筛选（含广告），无效参数返回明确错误；CSV 包含当前范围与时区。新增教程访问会话到点击、领取、请求、整文件请求成功的队列漏斗，教程排行、失败原因和免费链接领取后行为；外部渠道仅计跳转。领取归因随 Ticket 事务保存，幂等重放不改写来源；预览不采集。兑换码发行渠道使用截至期末的核销记录，避免生命周期计数污染历史报表。新增迁移 `0022`，同步调整统计数据留存。

- **内容发布**：新增站点内容快照与并发版本号；后台保存草稿、固定版本预览、发布差异、历史恢复和正式文件副本重试。已有站点导入/回填进入草稿，导出默认读取数据库正式内容；公开搜索和 SEO 路由隔离预览内容。
- **版本摘要**：版本详情支持按站点编辑、生成、预览和发布中文摘要，保留原文指纹以提示重新核对；存在其他未发布修改时禁止连带发布。
- **下载恢复**：当前标签页恢复有效凭证，领取接口支持幂等键与加密响应重放，查询实际剩余请求数。网关记录下载请求生命周期，页面显示准备/传输/结束/失败/未知状态，区分 Range 请求；维护任务清理过期重放记录和下载尝试。
- **迁移**：`0019` 内容版本；`0020` 下载状态与领取重放；`0021` 重放记录过期索引。部署须先运行迁移，再启动新版 Web/Admin/Gateway。

## 2026-12-08

- **security / reliability（P0 加固）**：
  - `POST /api/router/metrics` 接入 `GATEWAY_INTERNAL_TOKEN`（`timingSafeEqual`）鉴权与入参校验；`MetricsReporter` 改用独立 `http.Client` 并携带 Bearer Token。
  - 加固 Admin `/api/version` 鉴权、改密吊销其余会话与防爆破节流、登录消除用户名计时侧信道、Alertmanager Webhook `timingSafeEqual` 与生产 fail-closed、`SiteShell` JSON-LD 防 XSS 逃逸、Updater 硬链接逃逸校验与 `--no-same-owner`。
  - Go 网关防 DNS Rebinding（直连已校验 IP）、`os.OpenRoot` 防软链逃逸、`HEAD` MISS 免回源、断连续传解耦 `r.Context()`、消除并发字节统计串扰、`auto` 模式防非 CF 反代伪造 `CF-Connecting-IP`。
  - 修复告警恢复通知被 `meetsMinSeverity` 静默丢弃、GitHub Sync 304 未推进 `next_sync_at` 与多页覆盖首页 ETag、`bootstrap-entrypoint.sh` 迁移失败触发自动回滚、`restore.sh` 停全部写库服务并校验完整性、`host-healthcheck.sh` 消除 `/var/tmp` `source` 提权。
- **perf / reliability（P1–P3 优化）**：
  - SQLite 补齐 WAL 性能 PRAGMA、FTS 初始化记忆化、兑换/免费直链改 `BEGIN IMMEDIATE`、6 个热点清理与查询索引（迁移 `0018`）、维护任务分批清理与 `login_logs` 定期清理、防重入退出、`notify` 消除 18 次 N+1 查询并加超时。
  - Go 网关恢复 `sendfile(2)` 零拷贝、单事务批量 `FlushHitsBatch`、`MaxObjectSize` 校验、淘汰去重、singleflight 顺序修复、接通 Linux CPU 自适应限流与 `sync.WaitGroup` 优雅退出。
  - Web SSR 接入 `React.cache` 去重与 `Promise.all` 并行、公共 SEO 路由 5 分钟缓存 + `Vary: Host`、修复 `ThemeToggle` 挂载重置、补齐 `MobileNav` 无障碍与 `structured-data` 细节。
  - 部署与工程卫生：Nginx `client_max_body_size 512m` + `gzip`、systemd `content/` 写权限、Prometheus 路由基数收敛、容器 `healthcheck` 与 `no-new-privileges`、Admin CSRF 校验增强与 `global-error.tsx`、ESLint 覆盖 `lib/` 与 `components/`。
- **feat**：新增访客免费高速直链配额与 Cloudflare/反代真实 IP 解析、内嵌维护与私有仓库 Web 一键更新/回滚、宿主机独立探活脚本。

## 2026-12-07

- **feat(seo-submit / github-sync)**：打通 Release 同步后的自动 SEO 推送。将 `workers/seo-submit` 执行逻辑抽离为 `runner.ts`（`submitProjectReleases` / `submitAllActiveSites`，按 `published_at` 倒序取最新 10 条公开 Release），并在 `syncProject` 有新增/更新写入时 best-effort 调用 `submitProjectReleases`（未配置 `INDEXNOW_KEY` 时静默跳过），自动同步与后台手动同步均生效；补齐 3 条 runner 单元测试，并更新 `docs/DEPENDENCY_GRAPH.md`。
- **ci**：补齐 `master` 分支触发；接入 `@cncopy/site-bundle` 的 `verify:site-bundle` 验收、standalone 独立产物冒烟测试（`smoke-standalone.mjs`）以及 Docker 镜像与持久化目录冒烟测试（`deploy/scripts/smoke-docker.sh`）。
- **build / deploy**：完善 Web/Admin standalone 独立产物组装（`scripts/prepare-standalone.mjs`）、原生模块自检与自动重编（`scripts/ensure-native.mjs`）及 Docker Compose 持久化目录映射（`/data`、`/app/content`、`/data/uploads`）。

## 2026-09-18

- **fix(admin)**：统计页「曝光」恒为 0。`/api/stats` 原先取 `adMap['view']`，但广告事件只写入 `rendered` / `viewable` / `click` 三种类型，`view` 永远匹配不到，故「曝光」恒为 0（CTR 也因分母恒为 0 而从不显示）。现改为取 `rendered`：语义上「曝光（impression）」即广告被渲染出来，与 Dashboard「广告展示」既有口径（`apps/admin/app/api/dashboard/route.ts` 取 `rendered`）一致。E2E `ads-flow` 补断言 `views == rendered`，防止再次回归。
- **fix(web)**：无效预览令牌仍显示「预览 · Preview」提示条。`isPreviewRequest()` 原先只判断 `x-cncopy-preview` 请求头是否存在、不做签名校验，故伪造 / 过期令牌虽不切换站点（仍回落 Host 解析），提示条却会误导管理员以为看到的是预览内容。现改为复用与站点解析同一套校验（HMAC 签名 + 过期时间 + 站点存在），提示条与真实生效状态一致。E2E `preview-flow` 补断言：伪造令牌下站点与提示条均不切换。
- **fix(db)**：去掉 `login-logs.ts` 未使用的 `like` 导入（仓库唯一一条 lint warning；模糊查询实际走 `sql` 模板）。
- **test(e2e)**：`backup-flow` 的表格行数断言改为 `expect.poll` 轮询，消除脏库重跑时「备份列表首行已可见但后续行仍在插入」导致 `rows.count()` 拿到中间值的竞态（与业务改动无关的既有偶发）。
- **test(e2e)**：补齐四个此前缺失的回归面（共 11 条用例），均在本地（Windows + 全新 `migrate`/`seed` 库、web/admin/gateway 三进程）跑通：
  - `ads-flow.spec.ts`：后台建活动 + 挂广告位 → 前台下载页真实渲染（含「广告」合规标识）→ 点击走 `/go/ad` 记录并 302 → viewable 上报 → 统计接口读到 `rendered/click/viewable`（含 1s 批量 flush 的轮询等待）。用例幂等：同名活动/同广告位复用，避免重复运行产生同优先级候选导致加权轮播断言抖动。
  - `stats-flow.spec.ts`：统计页 KPI 与分布区块渲染、导出 CSV（`stats-YYYY-MM-DD.csv`，UTF-8 BOM + 指标行）、`/api/stats` 聚合字段结构。
  - `preview-flow.spec.ts`：未上线（DRAFT）站点按 Host 访问 404 → 后台签发预览令牌 → 前台按 siteId 渲染且跨页保持预览态 → 退出预览回落正式站 → 伪造令牌不切换站点 → 未登录不得签发令牌。
  - `site-bundle-flow.spec.ts`：导出站点定义包 → 改写成新站导入即建站（新站默认 DRAFT）→ 重复导入冲突 409 且不重复建站 → `onConflict=update` 覆盖 → 再导出内容往返一致；未登录不得导出。
- **test(web)**：`apps/web` 覆盖率门槛由「全局单层、基线 9%」改为**全局兜底 + 分目录门槛**。此前全局 9% 被 `web/app` 下的 SSR 页面与 route handler（由 E2E 覆盖，单测覆盖不到）稀释，等于没有约束。现按 `apps/web/lib/**`（单测真正覆盖的核心逻辑层）与 `apps/web/components/**` 分别设门槛，并补 13 条单测（`lib/format.test.ts`、`lib/observe.test.ts`）抬升基线：lib 由 18.89% → 23.45%，全局 lines 由 9.34% → 10.3%。已反向验证门槛有效（抬到 99% 时 `vitest` 退出码 1）。
  其余包（Node 原生覆盖率）仍只采集不设门槛：门槛参数需 Node ≥ 22.8，本地 Node 20 取不到同口径基线，已在 CI 与 `DEVELOPMENT.md` 标注收紧方式。
- **chore**：`next-env.d.ts` 不再纳入版本控制。Next 16 下 `next dev` 写 `.next/dev/types/*`、`next build` 写 `.next/types/*`，跟踪它会随「跑过 dev 或 build」持续产生噪音 diff（历史提交中反复回退的即此项）；首次 dev/build 会自动重建，缺失时 `tsc --noEmit` 仍校验通过（已用「两个应用均无该文件」实测）。
- **chore(ci)**：忽略 E2E 站点定义包用例写出的 `content/sites/e2e-bundle-*/` 内容目录，避免套件跑完留下未跟踪文件。
- **docs**：重新生成 `docs/DEPENDENCY_GRAPH.md`，补齐此前遗漏的 `@cncopy/observability` 包，并同步 `admin` / `maintenance` / `web` 的依赖行（该文件此前无 CI 校验，已随代码演进而漂移）。

## 2026-09-12

- **observability / admin**：后台现在能直接看到 **web / admin 自身进程的占用**（CPU / 内存 RSS / V8 堆 / 事件循环延迟 / 运行时长），「可观测性」页与控制台各新增一块展示。
  web 与 admin 是独立 Node 进程，prom-client registry 天生隔离，admin 页面读不到 web 的进程指标；因此照搬网关节点的「同机直写」—— 每个服务把自身占用写进新表 `service_metrics`（每服务只保留最新一行，当前水位而非时间序列），admin 统一读取。
  进程内每 5s 采样一次（仅内存读取）并以同一节奏写入，页面数据最多滞后 5 秒；首发前会跳过无采样窗口的首个样本，避免页面先显示一行「—」。
- **observability**：新增 `cncopy_process_cpu_percent{service}`（按核心数归一 0-100，与网关节点 CPU 列同口径）；事件循环延迟直方图改为**每次读完即重置**，读数只反映最近一个采样窗口（不重置会退化成进程生命周期均值，启动尖峰会长期拉高读数）；取值不可用时写入 `NULL`，不用 0 冒充「占用为零」。
- **db**：新增 `service_metrics` 表（迁移 `0015`）。
- **deploy**：Grafana Business Overview 补充 web / admin 进程占用面板；RUNBOOK 新增 §15.5。

## 2026-09-11

- **gateway**：新增进程运行时占用检测（CPU 占用率 / 累计 CPU 时间 / 常驻内存 RSS / goroutine / Go 堆），`/metrics` 暴露 `process_*`、`go_*` 指标及自适应状态（`cpu_throttled`、`download_concurrency_limit`）；采样与限流决策共用同一套平台实现（Windows `GetProcessTimes` + `K32GetProcessMemoryInfo`，Linux `getrusage` + `/proc/self/statm`），抓取路径零 syscall。
- **db / admin**：`gateway_metrics` 新增 `cpu_percent` / `memory_bytes`（迁移 `0014`），同机直写与 `POST /api/router/metrics` 均写入并在取值不可用时留 `NULL`；后台节点列表新增 CPU / 内存列，指标历史弹窗新增两条趋势图，Dashboard 节点表同步展示。
- **deploy**：监控模板补齐 `GatewayProcessCPUHigh` / `GatewayCPUThrottledLong` / `GatewayProcessMemoryHigh` 告警与 Gateway Overview 的进程 CPU/内存面板；RUNBOOK 新增 §15.4 运行时占用说明。

## 2026-09-09

- **修复**：`deploy/scripts/backup.sh` 备份入口由 `backup.ts` 更正为 `backup-cli.ts`，并增加快照落盘校验，消除「退出码 0 但未产出 DB 快照」的静默失败。
- **清理**：删除仓库根一次性产物（`ad-placements-preview.html`、`argus-design-review.md`、`immich.site-bundle.json`）与未被引用的临时脚本（`audit-images.mjs`、`backfill-demo-site-ads.py`、`restore-ad-creatives.py`、`verify-ad-resolve.ts`）。
- **体验**：兑换 / 下载体验打磨，并发不超发测试，网关契约注释。

## 2026-09-08

- **web**：下载/兑换体验打磨，SEO 长尾文章转化归因；下载页移动端筛选横向滚动；GitHub 官方下载跳转反馈。
- **测试**：兑换码「ticket → 网关落盘」端到端闭环；`apps/web` 纳入 JS 覆盖率基线。
- **admin**：在线会话列表分页；列表加载失败态统一 `ErrorState` + 重试。
- **maintenance**：定期清理已失效管理员会话；docker-compose 增加 maintenance 维护 Worker。
- **deploy**：`--services` 一键安装补齐 maintenance/github-sync 的 service+timer。
- **ui**：导出 `useDialogLifecycle` 供 web 弹窗广告消费。

## 2026-09-07

- **测试**：兑换直链尾段断言 + 响应式/暗色回归。
- **web**：图片加载优化 + Sentry 错误监控与 Web Vitals 接入；站内搜索限流 + 结果缓存、广告事件写入缓冲化。
- **seo**：长尾文章内容模型、富摘要、内链补全、`llms.txt` 教程链接、`Organization` 实体、页脚官方资源外链。
- **content**：immich 站点填充 4 篇中文长尾教程。
- **alert**：告警通知支持邮件/Bark 多渠道分级推送。

## 2026-09-06

- **ci**：覆盖率基线（Node 24 native + Go cover）。
- **gateway**：self-report 失败计数 + Prometheus 告警。
- **admin**：sync-runner 编排层单元测试（入队复用/僵尸复位）。
- **scripts**：启动脚本每次重新编译 gateway，避免跑旧二进制。

## 2026-09-05

- **observability**：新增可观测性包、`/api/metrics` 指标端点、慢查询阈值前端可调、大表留存清理；修复锁竞争采样污染/阈值热更新。
- **gateway**：同机节点自动直写心跳/指标，无需依赖 HTTP 上报；修复节点无法自动注册。
- **admin**：可观测性展示页与实时指标快照 API；快照导入导出；运维页首次进入不加载快照列表修复。
- **maintenance**：实现定时备份任务；新增 Playwright E2E 套件。
- **ui**：弹窗/Toast 交互重构（动画、焦点管理、可访问性）；弹窗尺寸体系统一与响应式适配；修复 Tailwind v4 不扫描 UI 包导致尺寸类未生成。
- **ads**：广告静默消失修复（创意数据恢复 + 三层防御 + 前台排版优化）。

## 2026-09-04

- **admin**：后台界面整体重构（全量 design token + 应用壳统一）；日志审计统一入口（登录/操作/系统/访问 4 Tab）；登录双写 + 访问/登录日志 + 审计清理；登录来源地址改用 `ip2region` 离线反查；手动同步异步化 + 自动同步可见性与频率控制。
- **web**：期刊风视觉改版，下载主推高速直链、弱化 GitHub 官方下载，新增兑换码购买引导；下载页自动检测无适配版本时回退到全量。
- **db**：新增 `login_logs` 表与读写 helper；新增 `sync_jobs` 任务表与 `sync.interval_hours` 设置。
- **github-sync**：同步改为内存 diff 消除 N+1；timer 改为 15min 轻量扫描。

## 2026-09-03

- **admin**：支持在后台调整域名跳转的站点/项目。
- **web**：预览令牌跨导航持久化并去除 `TICKET_SIGNING_SECRET` 依赖；下载页版本下拉显示发布时间。

## 2026-09-02

- **preview**：后台站点预览临时链接（签名 token，支持 DRAFT 站点）。
- **content**：新增 immich 站点 bundle 与中文内容。
- **github-sync / shared**：只同步稳定版并过滤非下载资产；资产分类支持 android/arm32 平台架构。
- **build / gateway**：修复 Turbopack `node:fs` panic；下载链路安全加固；对齐 web/gateway 客户端 IP 口径。

## 2026-09-01 及之前（架构收敛）

- **refactor**：业务逻辑拆分到 `@cncopy/services` 服务层；验收脚本 `verify:m5/m6/m9` 迁至 services，消除 db↔services 开发期循环；契约枚举改为 codegen 生成；`site-config` 并入 analytics 配置；admin API 批量迁移至 `defineApi` 路由骨架；maintenance 归位到 `workers/maintenance`；站点解析/配置收敛 + 网关契约化。
- **feat（初始）**：CN Copy 平台 V1 全栈初始提交；纳入 MaxMind GeoLite2 数据库文件（国家/城市/ASN）。
