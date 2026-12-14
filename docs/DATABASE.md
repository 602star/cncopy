# 数据库 Schema 参考

> Schema 定义于 `packages/db/src/schema/`（Drizzle ORM，SQLite / better-sqlite3）。
> 迁移文件位于 `packages/db/migrations/`（由 `drizzle-kit generate` 生成）。
> 数据层为 SQLite 单文件，本地与生产一致，无独立 DB 服务器。

## 多租户（`tenant.ts`）

| 表 | 说明 |
|----|------|
| `projects` | 项目（对应一个上游 GitHub 仓库 / 官方软件） |
| `sites` | 站点（多租户单元，`project_id` 关联项目，含 slug / 品牌 / 主题 / SEO 配置及可空的公告 JSON `announcement`） |
| `site_hosts` | 站点 Host 映射（PRIMARY/ALIAS、canonical、enabled），Host → site_id 解析 |

## 发布与分发（`releases.ts`）

| 表 | 说明 |
|----|------|
| `releases` | GitHub Release 元数据（版本、发布说明、状态、发布时间） |
| `release_assets` | Release 资产（文件名、大小、digest、平台/架构分类） |
| `asset_distributions` | 资产分发渠道（type=PAN/…、provider、目标 URL，供 `/go/*` 重定向） |

## 兑换码与授权（`redeem.ts`）

| 表 | 说明 |
|----|------|
| `redeem_batches` | 兑换码批次（授权范围、总量、过期时间） |
| `redeem_codes` | 兑换码（HMAC 哈希存储，状态机：未使用/已使用/禁用/过期） |
| `card_inventory` | 自动发卡专用库存，保存随机种子、前缀、发放时间和全局唯一订单号、幂等键 |
| `download_tickets` | 下载授权票据（签名、范围、剩余次数、TTL） |

## 下载数据面（`download.ts`）

| 表 | 说明 |
|----|------|
| `download_feedback` | 按站点、目标、原因合并的反馈及处理时间 |
| `download_sessions` | 下载会话（ticket / asset / 客户端 IP） |
| `download_events` | 下载事件（渠道跳转 / 兑换 / 下载结果，缓冲批量写） |

## 广告（`ads.ts`）

| 表 | 说明 |
|----|------|
| `ad_slots` | 标准广告位（HOME_AFTER_HERO / DOWNLOAD_TOP / FOOTER_PROMO 等） |
| `ad_campaigns` | 广告活动（创意、目标 URL、起止时间、优先级/权重、滚动曝光上限 `frequency_cap`） |
| `ad_placements` | 广告投放（campaign × slot × 站点 + device/page 规则） |
| `ad_events` | 广告事件（曝光 / 可见曝光 / 点击，缓冲写） |

## 网关（`gateway.ts`）

| 表 | 说明 |
|----|------|
| `gateway_nodes` | 网关节点（node_id、endpoint、region、weight、心跳） |
| `gateway_metrics` | 网关指标（带宽 / 缓存命中率 / 磁盘水位 / 活跃连接 / 进程 CPU / 内存） |

## 服务进程占用（`service.ts`）

| 表 | 说明 |
|----|------|
| `service_metrics` | web / admin 自身进程水位（CPU / 内存 RSS / 堆 / 事件循环延迟 / 运行时长），**每服务只保留最新一行** |

- web 与 admin 是独立进程，prom-client registry 隔离，admin 页面读不到 web 的进程指标；
  因此每个服务把自身占用写进本表（同机直写），由 admin 统一展示。
- 写入与读取均在 `@cncopy/observability`，读取响应为 `readServiceUsage()`。
- 与 `gateway_metrics` 不同，本表是「当前水位」而非时间序列，无需保留策略。

## 日志与审计

| 表 | 文件 | 说明 |
|----|------|------|
| `system_logs` | `logs.ts` | 系统运行日志 |
| `login_logs` | `login-logs.ts` | 管理员登录日志（来源地址经 `ip2region` 反查） |
| `audit_logs` | `audit.ts` | 操作审计（action / entity_type / before-after） |

## 会话与设置

| 表 | 文件 | 说明 |
|----|------|------|
| `admin_sessions` | `admin_sessions.ts` | 管理员在线会话 |
| `settings` | `settings.ts` | 平台级设置（key-value，如 backup.enabled / sync.interval_hours / observability.*） |

## 内容与同步

| 表 | 文件 | 说明 |
|----|------|------|
| `site_contents` | `site-content.ts` | 站点中文内容（首页 / 教程文章 / FAQ 等结构化 JSON） |
| `sync_jobs` | `sync.ts` | GitHub 同步任务（状态机 + 日志） |

## 访客配额与可观测性状态（迁移 0016–0018）

| 表 | 文件 | 说明 |
|----|------|------|
| `free_quota_grants` | `redeem.ts` | 访客免费高速直链滑动窗口领取记录（HMAC 摘要，无明文 IP/指纹） |
| `obs_alert_states` | `obs.ts` | 告警触发/恢复持久化状态机与去抖记录 |
| `obs_job_heartbeats` | `obs.ts` | 定时任务心跳、耗时与连续失败计数 |

- **迁移 `0018`**：补齐 `download_sessions(created_at / ticket_id / code_id)`、`download_events(created_at)`、`gateway_metrics(reported_at)`、`download_tickets(status, expires_at)` 热点清理与告警查询索引。

## 说明

- **迁移约束**：`migrations/meta/` 下 snapshot 与 `_journal.json` 需随迁移一并提交（见 `RUNBOOK.md` §18）。
- **内容事实源**：站点中文内容同时以 `content/sites/<slug>/site-content.json` 存在；`site_contents` 表为「内容入 DB」迁移路径（见 `RUNBOOK.md` §6.1）。
