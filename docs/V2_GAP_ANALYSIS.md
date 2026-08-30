# 页面功能完善度分析与差距报告

> 目标：回答「离一个成熟的项目还差哪些功能」，并给出可执行的补齐建议。
> 基线：V1 已交付（M1–M11 全部里程碑完成，数据层为 SQLite 单文件）。
> 依据：`AI_DEVELOPMENT_SPEC.md`（事实源）、`V1_IMPLEMENTATION_PLAN.md`、`docs/V1_COMPLETION.md`，以及 `apps/web`、`apps/admin` 的逐页代码盘点。

---

## 实施状态总览（2026-08-26 更新）

> **P0（G1/G2/G3）与 P1（G4/G5/G6/G7）已全部实施并验证通过**；G8（实时日志）也已完成落地。

---

## 一、总体结论

- **功能骨架已经相当完整，不是空壳。** 前台 9 个页面、后台 15 个模块全部有实质实现（完整 CRUD、分页/搜索/排序、图表、审计、备份恢复、会话管理），没有发现「TODO / 占位 / coming soon」式的空页面。
- 与 spec §13 的菜单结构对照，**后台菜单覆盖度约 90%**，前台覆盖 6 大公开页面 + SEO/AI Search + 三渠道下载。
- 差距主要集中在三类：
  1. **spec 里明确设计、但只做了「简化版」或「API 有、UI 没接」的流程**（建站向导、健康检查）。
  2. **数据模型缺字段导致的能力缺失**（授权到期告警）。
  3. **「锦上添花」的增强项**（站内搜索、多语言、暗色模式、Worker 管理、实时日志），多数在 V1 属于「非目标」，属于 V2 需求。

---

## 二、现状盘点（逐页面对照）

### 2.1 前台 `apps/web`

| 页面/路由 | 状态 | 说明 |
|---|---|---|
| `/` 首页 | ✅ 完整 | Hero + 最新版本 + 功能特性 + 快速链接，SSR + JSON-LD |
| `/download` 下载 | ✅ 完整 | 版本切换 + 资产分类 + 三渠道按钮（GitHub/网盘/兑换码直链） |
| `/releases` 更新日志 | ✅ 完整 | 列表 + 详情 `/releases/[tag]` + loading 态 |
| `/install` 安装 | ✅ 完整 | 内容驱动步骤列表 |
| `/faq` 常见问题 | ✅ 完整 | 内容驱动 Q/A |
| `/about` / `/privacy` / `/contact` | ✅ 完整 | 内容驱动静态页 |
| SEO 路由（robots/sitemap/llms.txt/feed.xml） | ✅ 完整 | 敏感路径 disallow、按站枚举、GPTBot 可配置 |
| 下载渠道（/go/github、/go/pan、/go/ad） | ✅ 完整 | 服务端记录 + 防开放重定向 302 |
| 兑换码直链（/api/redeem） | ✅ 完整 | 事务扣减 + Ticket 发放 |

### 2.2 后台 `apps/admin`

| 模块 | 状态 | 说明 |
|---|---|---|
| 仪表盘 | ✅ 完整 | 概览/今日统计/待办/站点健康/节点，待办由真实数据驱动 |
| 项目 Projects | ✅ 完整 | CRUD + GitHub owner/repo + 授权备注 |
| 站点 Sites | ✅ 完整 | CRUD + 主题编辑器（5 预设 + 色板）+ SEO/Umami 配置 |
| 内容 Content | ✅ 完整 | 8 个 Tab 在线编辑（Hero/特性/下载/安装/FAQ/关于/隐私/联系） |
| 域名 Hosts | ✅ 完整 | PRIMARY/ALIAS/DOWNLOAD 类型管理 |
| 发布 Releases | ✅ 完整 | 列表 + 资产管理 |
| 同步 Sync | ✅ 完整 | 手动触发 + 同步状态/连续失败/错误展示 |
| 网盘 Pan | ✅ 完整 | 待上传/就绪 Tab + 链接/提取码录入 |
| 兑换码 Redeem | ✅ 完整 | 批次列表 + 详情 + 导出 |
| 广告 Ads | ✅ 完整 | Campaign + Placement 双层管理 + 页面/设备规则 |
| 节点 Nodes | ✅ 完整 | CRUD + 指标历史曲线 |
| 统计 Stats | ✅ 完整 | 趋势/渠道/缓存饼图 + CSV 导出 |
| 审计 Audit | ✅ 完整 | 只读 + 筛选 + before/after diff |
| 运维 Ops | ✅ 完整 | SQLite 在线快照备份/恢复 |
| 设置 Settings | ✅ 完整 | 密码/登录锁定/会话/告警 Webhook/备份/审计留存 |

---

## 三、差距清单（对标 spec）

### P0 — 关键缺口（影响「成熟度」，建议优先）

#### G1. 新建站点向导缺失（spec §13.3）

- **现状**：`apps/admin/app/(admin)/sites/page.tsx` 的「新建站点」只是一个 4 字段弹窗（project_id / domain / slug / name_zh）。
- **spec 要求**：8 步向导 —— 选/建项目并填 GitHub → 主域/www/下载域 → Logo + 主题预设 → 最小中文内容 → SEO 模板 → 下载渠道与缓存策略 → 生成 DNS/Tunnel 提示 → 健康检查通过后发布。
- **影响**：新站上线依赖手工在多处补内容/主题/SEO，容易漏配；不符合「新增项目必须是配置/后台操作」的架构契约精神。
- **涉及文件**：`apps/admin/app/(admin)/sites/page.tsx`（改造为多步向导），可复用已有 API（`/api/sites`、`/api/sites/[id]/content`、`/api/sites/[id]/health`）。
- **是否需要改表**：否（现有字段够用）。
- ✅ **已实施**：新建站点改为 4 步向导（选项目 → 域名 → 品牌/主题 → 确认），创建后衔接健康检查；顺带修复 slug 未落库。

#### G2. Site Health Check 未接入后台 UI（spec §13.4）

- **现状**：API 已完整 —— `apps/admin/app/api/sites/[id]/health/route.ts` 实现了 spec 要求的 10 项检查（DNS/HTTPS、Canonical、robots、Sitemap、Metadata、Schema、GitHub、Downloads、Analytics、Ads），但 **sites 页面没有任何「健康检查」按钮，结果无处展示**。
- **影响**：健康检查能力「有后端没前端」，等于不可用；也导致 G1 的「通过后发布」环节无法闭环。
- **涉及文件**：`apps/admin/app/(admin)/sites/page.tsx` 加「健康检查」入口 + 结果弹窗/面板（复用 `/api/sites/[id]/health`）。
- **是否需要改表**：否。
- ✅ **已实施**：站点列表新增「健康检查」按钮 + 10 项结果弹窗（复用 `/api/sites/[id]/health`）。

#### G3. 授权到期告警缺失（spec §14.4）

- **现状**：`packages/db/src/schema/tenant.ts` 中 `projects` 有 `license_name` + `authorization_note`，但**没有授权到期时间字段**；后台项目页也无到期告警展示。
- **spec 要求**：「每个项目后台记录授权/许可依据和到期时间（如有），到期前告警」。
- **影响**：无法对即将到期的授权提前预警，存在合规风险。
- **涉及文件**：
  - 数据层：`projects` 增加 `authorization_expires_at`（integer timestamp，可空）+ migration。
  - API：`/api/projects`、`/api/projects/[id]` 透传该字段。
  - UI：`apps/admin/app/(admin)/projects/page.tsx` 表单 + 列表展示。
  - 告警：复用 `settings.ts` 的 alert webhook 通道，新增「授权即将到期」告警项（可选）。
- **是否需要改表**：**是**（新增字段 + migration）。
- ✅ **已实施**：`projects` 新增 `authorization_expires_at` + 迁移 `0004`；项目页展示/编辑到期，列表含「已过期 / N 天后到期」徽标。

### P1 — 增强项（提升体验与运营效率）

#### G4. 前台站内搜索缺失

- **现状**：前台导航与页脚均无搜索入口；无 `/search` 页与检索 API。
- **建议**：按站点对 Release/资产/FAQ 做轻量检索（SQLite LIKE 或 FTS5），新增 `/search` 页 + `/api/search`。注意保持跨租户隔离（必须带 `project_id` 边界）。
- ✅ **已实施**：新增 `/search` 页 + `/api/search`（按 `project_id` 隔离，LIKE 检索 Release/资产/FAQ），桌面与移动导航均接入搜索入口。

#### G5. 后台 Dashboard 缺「搜索」模块（spec §13.2，标注为可选）

- spec 原文允许「可通过外部平台查看或导入」，因此优先级低；若要补齐，可在 Dashboard 增加「搜索点击/索引异常」占位卡片。
- ✅ **已实施**：Dashboard 新增「搜索 / SEO」卡片（站内搜索状态 + 各活跃站点 `/search` 入口 + 外部平台查看提示）。

#### G6. System → Workers 菜单缺失（spec §13.1）

- **现状**：spec 菜单含「Workers」，当前后台只有「同步」页手动触发 GitHub 同步，无 worker/定时任务的管理与健康状态 UI。
- **建议**：增加「任务/Worker」页，展示 github-sync 的调度状态、下次运行时间、历史执行结果；可选支持手动调度。
- ✅ **已实施**：新增「任务」页（`/workers`），展示 github-sync 调度概览、待调度队列、立即同步；侧边栏接入菜单。

#### G7. 前台用户端主题切换（暗色模式）缺失

- **现状**：主题由后台站点级控制（`theme_json`），前台无用户级切换。
- **建议**：在 SiteShell 增加「跟随系统 / 亮 / 暗」切换，用 CSS 变量实现，不影响站点品牌色。
- ✅ **已实施**：SiteShell 增加三态切换（亮/暗/跟随系统），localStorage 持久化 + 防闪烁脚本，品牌色保持不变。

#### G8. 后台实时日志/运行状态查看缺失

- **现状**：有结构化日志（JSON）+ Prometheus 指标，但后台无日志查看页。
- **建议**：可选；优先依赖外部监控（Prometheus/Grafana），后台仅提供「服务健康状态」聚合视图即可。
- ✅ **已实施**：新增 DB 持久化运行日志（`system_logs` 表 + migration `0005`）+ admin「运行日志」页（`/logs`，级别/服务/关键字筛选、实时刷新、加载更多、手动清理），并接入 github-sync、maintenance、备份等关键事件写入。

### P2 — 明确非目标（spec 已声明 V1 不做，若要做属 V2 新需求）

| 项 | 说明 |
|---|---|
| 用户注册/登录/积分/论坛/评论/社区 | spec「非目标」明确排除 |
| 站内扫码支付/订单回调/财务系统 | spec「非目标」明确排除 |
| Release 全量镜像仓库 | 架构决策禁止预下载 |
| 实时抓取官网 + 在线机翻 | spec 明确不做，内容走结构化中文发布 |
| 批量低价值 SEO 文章 | spec 明确不做 |

---

## 四、建议实施优先级

| 优先级 | 项 | 工作量 | 是否改表 |
|---|---|---|---|
| P0 | G2 健康检查接入 UI | 小（1 个页面 + 1 个结果弹窗） | 否 |
| P0 | G1 建站向导（先做「分步」骨架，含 G2 收尾） | 中（重做新建站点交互） | 否 |
| P0 | G3 授权到期字段 + 告警 | 中（改表 + migration + 前后端） | **是** |
| P1 | G4 站内搜索 | 中（新增页面 + 检索 API） | 否 |
| P1 | G6 Worker 管理页 | 中 | 否 |
| P1 | G7 暗色模式切换 | 小 | 否 |
| P1 | G5 Dashboard 搜索模块 | 小 | 否 |
| P2 | G8 实时日志（DB 持久化 + 后台日志页） | 中（新增表 + API + 页面 + 接入点） | **是**（新增 system_logs 表） |

---

## 五、验证结论（2026-08-26 复核）

已实际跑通并通过：

- 全仓 typecheck（9 包）✅
- 全仓 lint（9 包）✅
- `apps/web/components/AssetList.test.tsx` 组件测试 2/2 ✅
- `apps/admin` 单元测试 23/23 ✅（含新增 system_logs 的 maintenance 任务）
- 完整 build（web + admin）✅（`/logs`、`/api/logs` 进入构建产物）
- migration `0005`（system_logs）已应用 ✅

历史债务（AssetList 测试的 typecheck 报错、vitest 配置加载失败）均已消除。

---

*报告生成时间：2026-08-26（本地时区 UTC+8）*
