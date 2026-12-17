# HTTP API 参考

> 路由实现位于 `apps/web/app/**`（前台）与 `apps/admin/app/**`（后台）。
> admin 除登录 / 告警 webhook 外均需会话鉴权（`SESSION_SECRET` 签名 cookie）。
> 统一响应风格由 `apps/admin/lib/api.ts` 的 `defineApi` / `defineIdApi` 骨架提供。

## Web 前台（公开）

### 站点与 SEO

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查（db 状态） |
| GET | `/api/directory` | 公开目录。支持 `q`、`group`、`popular=true`、`page`，返回 `entries`、命中数 `total`、目录总数 `count`、分组与页大小 |
| GET | `/api/site` | 当前 Host 的站点基础数据（Host 解析 + 多租户） |
| POST | `/api/conversions/visit` | 记录本站已发布教程的匿名浏览会话（30 分钟去重；预览不采集） |
| GET | `/api/search` | 站内搜索（固定窗口限流 + 结果缓存） |
| GET | `/sitemap.xml` | 站点地图（可索引 release / 长尾文章） |
| GET | `/robots.txt` | 爬虫规则 |
| GET | `/llms.txt` | LLM 友好站点说明 |
| GET | `/feed.xml` | RSS/Atom 更新订阅 |

### 下载授权与渠道

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/cards/issue` | 按站点和批次签名发卡，见[接入示例](CARD_ISSUANCE.md) |
| POST | `/api/download-feedback` | 提交 `reason` 和可选的网盘 `pan` 或版本 `tag` 与文件 `asset`。同一站点每 IP 每进程每分钟最多 5 次。启用 Turnstile 时带 `token` |
| POST | `/api/redeem` | 兑换码 → 下载 Ticket；支持 `Idempotency-Key` 防重复核销 |
| POST | `/api/free-ticket` | 免费领取直链；支持 `Idempotency-Key` 防重复扣配额 |
| POST | `/api/download/status` | `{ticket, asset_id}` 查询凭证余量与下载请求状态，不扣额度 |
| GET | `/go/download?ref=<slug>` | 记录已知教程会话的下载入口点击并跳转到本站下载页 |
| GET | `/go/github/[assetId]` | GitHub 官方渠道跳转（记录事件 + 302） |
| GET | `/go/pan/[distributionId]` | 网盘（PAN）渠道跳转（防开放重定向 / 跨租户） |
| GET | `/go/ad/[placementId]` | 广告点击跳转（记录 click + 302） |
| POST | `/api/ad/viewable` | 广告可见性上报，客户端限频后另传 `event=rendered` 记录实际投放 |

网关 `GET /d/{ticket}` 和 `HEAD` 使用相同格式的 SHA256 强 ETag。带 `If-Range` 的续传只有在强校验器匹配时才返回分段，版本不匹配时重新返回整文件。冷缓存收到错误的上游分段时返回 502。严格校验下缺少摘要返回 `DIGEST_REQUIRED`，无法为校验预留空间返回 `CACHE_UNAVAILABLE`，均为 503。

### 指标与调度

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/metrics` | Prometheus 文本指标（web 进程） |
| GET | `/api/router` | 网关节点调度决策（返回最优节点 endpoint） |
| POST | `/api/router/metrics` | 网关带宽/资源占用指标上报 + 节点自动注册/心跳 |

上报的 `bytes_sent` 是进程启动以来累计发送的字节数。`bandwidth_usage` 可传 0 到 1，未提供或为 -1 时按同一节点相邻采样与配置的最大 Mbps 推算。`GET /api/router` 的 `nodes[]` 同时提供原始 `weight`、供 Nginx 使用的 `effective_weight` 和可为空的 `bandwidth_usage`。无健康节点返回 503。

## Admin 后台（需鉴权）

### 认证

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/login` | 登录（限流 + 登录日志） |
| POST | `/api/auth/logout` | 退出 |
| GET | `/api/auth/me` | 当前会话信息 |

### 项目 / 站点 / Host

| 方法 | 路径 | 说明 |
|------|------|------|
| GET / POST | `/api/projects` | 项目列表 / 新建 |
| GET / PATCH | `/api/projects/[id]` | 项目详情 / 更新 |
| GET / POST | `/api/sites` | 站点列表 / 新建 |
| GET / PATCH | `/api/sites/[id]` | 站点详情 / 更新，`announcement` 接收 `{text, url?, start?, end?}`，时间用带时区的 ISO 8601，设为 null 下线 |
| GET / PUT / POST | `/api/sites/[id]/content` | 正式内容读取、保存草稿、发布 / 恢复 / 文件副本重试 |
| GET | `/api/sites/[id]/export` | 默认导出正式内容，`?draft=1` 导出草稿 |
| POST | `/api/preview-token` | `{siteId, revisionId?}` 签发站点或固定内容版本的预览令牌 |
| GET | `/api/sites/[id]/health` | 站点健康巡检 |
| POST | `/api/sites/import` | 导入站点定义包（一键建站） |
| POST | `/api/sites/batch-status` | 站点批量状态 |
| GET / POST | `/api/hosts` | Host 列表 / 新建 |
| GET / PATCH / DELETE | `/api/hosts/[id]` | Host 详情 / 更新 / 删除 |

### 发布 / 资产 / 网盘分发

| 方法 | 路径 | 说明 |
|------|------|------|
| GET / POST | `/api/intake` | 接入清单。POST 提交 `action=preview` 和数组 `inputs`，修正原批次时附带 `batch`。GET 按 `batch` 获取逐行预览、确认令牌与上线进度。POST 提交 `action=confirm`、`batch`、`token`，令牌变化返回 409 |
| GET / POST | `/api/fleet` | GET 按 `group`、`kind` 和 `page` 查询待办，`export=1` 每页最多 5000 项。POST 支持 refresh、claim、retry、policy 以及带 batch 和站点 id 的 launch、verify、rollback |
| GET / POST | `/api/releases` | 版本列表与新建。GET 支持 q、status、project_id、group_name、project_tag、sort、direction、page、limit，先过滤再分页。view=options 需项目 ID，最多 30 条 |
| GET / PATCH / POST | `/api/releases/[id]` | Release 详情 / 更新 / 资产操作 |
| DELETE | `/api/releases/[id]/assets/[assetId]` | 删除资产 |
| GET / PUT | `/api/releases/[id]/summary` | 按目标站点读取、保存或发布中文摘要 |
| POST | `/api/releases/[id]/summary-draft` | 生成摘要编辑稿，包含原文指纹 |
| GET / POST | `/api/pan-distributions` | 网盘列表与新建。按 tab、provider、q、group、tag 过滤，page 从 1 开始。ids 给出本页顺序，distributions 含本页关联项目的其他渠道。view=projects 查询项目选项，project_id 查单项目 |
| POST | `/api/pan-distributions/batch` | 同一项目批量登记网盘分享和待上传任务 |
| GET | `/api/pan-distributions/files?project_id=N` | 上传参考，返回项目首选公开版本 `release` 、可下载文件 `files` 和逐渠道差异 `changes`。仅就绪、公开的标准 GitHub 下载地址返回 `github_url`，其他来源返回 `null` |
| POST | `/api/pan-distributions/check` | 管理员手动巡检指定网盘链接，单次最多 50 条 |
| PATCH / DELETE | `/api/pan-distributions/[id]` | 网盘分发更新 / 删除 |

新建和修改网盘渠道时，`url` 只接收单条 HTTP(S) 链接，分享文案由后台页面在浏览器中解析。同项目同一网盘类型重复时返回 `409 duplicate_pan`。新建时优先复用同步生成的空白待办，返回 `201` 和该记录的 ID。修改链接会清除旧巡检结果，未传 `access_code` 时同时清除旧提取码。

列表中项目和渠道的 `release` 表示当前首选公开版本。每个渠道另有上次确认的版本 `uploaded`、时间 `confirmed_at` 和修订号 `revision`。单条 PATCH 可带 `revision` 防止覆盖并发修改。单条及批量写入可传 `release_id` 确认该版本，仅适用于填写了分享的就绪或需授权渠道。版本或修订号已变化时返回 `409 pan_changed`。更换链接、网盘类型或改回待上传时，未重新确认的旧记录会清除。

批量请求体为 `{project_id, release_id?, items: [{provider, url, access_code?, id?, revision?}]}`。每批 1 至 9 个不同网盘。新渠道可传 `url: null` 创建待办。修改已有渠道必须传列表中的 `id` 和 `revision` 以及非空链接，保留原优先级及需授权状态。沿用原链接且省略提取码会保留原码。禁止批量覆盖已禁用、手动失效的渠道或沿用已检测失效的链接。整批校验后在同一事务中保存，成功返回 `201 {ok, ids, checkable}`，其中 `checkable` 为可选的后续巡检 ID 列表。

### GitHub 同步

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/sync/[projectId]` | 手动同步单项目 Release 元数据 |
| POST | `/api/sync/batch` | 指定最多 500 个项目手动入队，复用已有任务 |
| GET | `/api/sync/jobs?batches=recent` | 最近 5 个批次的排队、运行、成功、无变化、失败、跳过和清理数量 |
| GET | `/api/sync/jobs` | 同步任务列表 |
| GET | `/api/sync/jobs/[id]` | 同步任务详情（轮询终态） |

### 兑换码

| 方法 | 路径 | 说明 |
|------|------|------|
| GET / POST | `/api/redeem-batches` | 兑换批次列表 / 新建 |
| GET | `/api/redeem-batches/[id]/detail` | 批次明细 |
| GET | `/api/redeem-batches/[id]/export` | 批次导出 |
| POST | `/api/redeem-codes/lookup` | 请求体 `{code}`，返回次数、有效期、订单、最近 30 张 Ticket 及其最近 200 次下载尝试 |
| PATCH | `/api/redeem-codes/[id]` | 每次传一个字段，`enabled` 启停、`add_uses` 增加总次数、`extend_days` 从较晚的当前时间或到期时间起延期 |
| POST | `/api/redeem-codes/batch-status` | 兑换码批量状态 |

### 广告

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/ad-performance` | 近 30 天按活动、站点、广告位和投放分组的事件数及未来 7 天到期的已启用活动 |
| GET / POST | `/api/ad-campaigns` | 广告活动列表 / 新建 |
| PATCH / DELETE | `/api/ad-campaigns/[id]` | 广告活动更新 / 删除。频控字段 `frequency_cap` 为 `{max_impressions, window_minutes}` 或 null。按同站点浏览器本地存储跨投放位计数，未配置的弹窗每个投放位 24 小时一次 |
| GET / POST | `/api/ad-placements` | 广告投放列表 / 新建 |
| PATCH / DELETE | `/api/ad-placements/[id]` | 广告投放更新 / 删除 |
| GET | `/api/ad-slots` | 标准广告位列表 |
| PATCH | `/api/ad-slots/[key]` | 广告位开关等配置 |

### 统计 / 观测 / 日志

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/dashboard` | 经营 Dashboard 聚合 KPI 与 `todos.feedback` 待处理反馈 |
| PATCH | `/api/download-feedback/[id]` | 传入当前 `{reports}` 标记已处理，若累计次数发生变化则返回 409。下一轮平台巡检同步告警状态 |
| GET | `/api/stats` | 访问统计（`range=today|7d|30d|all|custom`） |
| GET | `/api/metrics` | Prometheus 指标（admin 进程） |
| GET | `/api/observability` | 进程内实时观测快照（结构化 JSON，另含 `services`：web / admin 自身进程占用） |
| GET / POST | `/api/nodes` | 网关节点列表 / 新建 |
| PATCH / DELETE | `/api/nodes/[id]` | 节点更新 / 删除 |
| GET | `/api/nodes/[id]/metrics` | 单节点指标 |
| GET / DELETE | `/api/logs` | 系统运行日志 / 清理（`?days=`） |
| GET | `/api/logs/facets` | 日志筛选下拉选项 |
| GET / DELETE | `/api/login-logs` | 登录日志 / 清理 |
| GET / DELETE | `/api/access-logs` | 访问日志 / 清理 |
| GET / DELETE | `/api/audit` | 操作审计 / 清理（`?days=90`） |
| GET | `/api/audit/facets` | 审计筛选下拉选项 |

### 设置 / 运维

| 方法 | 路径 | 说明 |
|------|------|------|
| GET / PUT | `/api/settings` | 平台设置读取 / 写入 |
| POST | `/api/settings/password` | 修改管理员密码 |
| GET / POST | `/api/backup` | GET 返回数据库快照列表及 full（完整备份开关、间隔、最近一次演练结果和目录可读性），POST 只创建数据库快照 |
| GET | `/api/backup/[name]` | 下载指定快照文件 |
| POST | `/api/backup/import` | 上传 `.db` 快照落为一条快照 |
| POST | `/api/backup/restore` | 从同版本数据库快照恢复（`{ name }`），成功返回 `safety` 安全副本名，管理员需重新登录 |
| GET | `/api/ops/event-queues` | 统计队列状态、待写入与隔离数量、最早时间（Unix 秒）及失败原因 |
| POST | `/api/ops/event-queues` | `{ name }` 指定列表中的队列，最多重放当前数据库的 100 条隔离事件，返回 `moved` |
| GET / POST | `/api/sessions` | 在线会话列表 / 操作 |
| POST | `/api/preview-token` | 为站点签发有时效的预览令牌 |

### 告警

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/alerts` | 后台告警中心，返回当前告警、最近恢复记录及通知开关与配置状态 |
| POST | `/api/alerts/test` | 测试发送告警通知 |
| POST | `/api/alerts/alertmanager` | Alertmanager webhook 桥接（`ALERTMANAGER_WEBHOOK_TOKEN`） |

### 健康

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查 |


## 内容发布与下载恢复契约

- `GET /api/sites/:id/content` 默认返回正式内容；`?mode=editor` 返回草稿、正式内容、并发版本号、快照编号及最近 50 条历史；`?revision=<id>` 返回本站指定快照。
- `PUT /api/sites/:id/content` 请求为 `{content, version}`，只保存草稿。旧的直接提交内容 JSON 方式不再用于发布。
- `POST /api/sites/:id/content` 请求为 `{action, version, revision_id?}`。`publish` 发布当前草稿；`restore` 将历史快照复制为新草稿；`sync-file` 重试同步正式内容的文件副本。版本冲突返回 409，前端保留当前编辑。
- 发布在 SQLite 事务中更新正式内容、快照与审计。文件副本失败时 `fileSyncPending=true`，正式内容已经生效，可从内容页重试；默认导出直接读正式数据库内容。
- `PUT /api/releases/:id/summary` 接收 `{siteId, version, summary, sourceHash, publish}`。`publish=true` 时如存在此摘要以外的未发布修改，返回 409；`publish=false` 合并到站点草稿，保留其他修改。
- 草稿预览固定到签名中的站点与快照，私有缓存且禁止索引。公开搜索、robots、Sitemap、llms.txt、RSS 忽略预览上下文；搜索缓存包含正式内容版本号。
- 新客户端为每次领取生成随机 `Idempotency-Key`，网络重试复用此键。服务端事务中同时完成核销与加密响应记录，24 小时后清理；绑定不同站点、资产或领取参数时返回 `IDEMPOTENCY_CONFLICT`，过期凭证返回 `ISSUANCE_EXPIRED`，显式重新领取需换键。
- `/api/download/status` 返回 `valid/reason/expires_at/remaining_requests/state/outcome/is_range` 等字段。状态为 `ready/preparing/transferring/settling/ended/failed/unknown`。`pending_requests` 表示在途预占数，`refunded` 表示该尝试是否已返还额度。最后一次额度处于预占时 `valid=true` 且 `remaining_requests=0`，客户端应保留凭证、轮询状态并暂停发起新请求。这是服务端请求状态，不代表浏览器已保存完整文件；Range 请求单独标记。网关状态写入失败不影响文件传输，失去心跳显示 unknown。
- 当前标签页用 sessionStorage 恢复未过期凭证，恢复前重新校验站点、资产与余量；不保存明文兑换码。状态查询与 HEAD 探测不计作下载会话。


## 下载失败与备用渠道

- 在 `/api/download/status` 中，失败或心跳超时的下载尝试可返回 `alternatives`。每个选项包含 `channel/id/label/accessCode/automatic`，只给出本站跳转所需信息。前台按 `/go/github/{id}` 或 `/go/pan/{id}` 跳转，保留教程来源 `ref`。跳转接口重新校验项目归属与状态，不签发票据。
- 仅本次点击触发的非分段传输遇到 `UPSTREAM_ERROR`、`WAITER_TIMEOUT`、`DRAINING`、`TOO_MANY_REQUESTS` 或 `INTERNAL` 时，前台开始 5 秒倒计时。优先选择该文件的公开 GitHub 官方渠道，其次选择巡检可访问、无需授权或提取码的项目网盘。用户可以取消、手动选择或用原链接重试。倒计时中切到后台会取消自动切换。恢复会话、状态不明、用户取消、校验失败和分段请求均不触发自动跳转。
- 网盘按项目配置，文件版本需用户核对。旧链接已失效时，`/go/pan/{id}` 选择同项目其他可用链接。优先免授权、巡检可访问的渠道，同条件下 `sort_order` 越小越靠前（0 至 9999），最后按 ID 排序。需要授权或提取码时先返回本站下载页。只对实际外跳的供应商记录事件。停用、待上传、跨项目或没有可用备选时返回 404。

## 网盘巡检

- `pan_health` 取值为 `healthy/dead/unknown`，未检测为 null。修改地址会清空检测结果和时间。维护任务每轮最多取 40 条从未检测或距上次检测至少 6 小时的 `READY/AUTH_REQUIRED` 链接，按最早检测时间优先。每批并发 4 条，单条超时 5 秒。
- 巡检只请求支持的 HTTPS 网盘域名，不跟随重定向，最多分析前 16 KiB。HTTP 404、410 或页面明确提示失效时自动隐藏，复检可访问时恢复展示。超时、限流、服务异常或不支持的域名需人工确认，不改变已下线链接的可用性。页面可访问不保证分享内容和提取码有效。
- 手动检测接收 `{ ids?, markInvalid? }`，也可检测人工标记的 `INVALID` 链接。默认保存巡检结果，`markInvalid: false` 只读，`markInvalid: true` 将明确失效的链接另标为 `INVALID`。人工禁用和人工标记失效的链接不会自动上线。响应包含 `checked/invalidCount/unknownCount/results`，每条的 `applied` 表示结果是否写入，检测期间改过的链接不会被旧结果覆盖。

## 统计与转化口径（2026-12-14）

`GET /api/stats?range=today|7d|30d|all|custom&site_id=<id>&from=<date>&to=<date>`：

- 所有指标应用所选站点和同一时间窗口，广告事件也按 `site_id` 过滤。非法范围、站点编号或日期返回 400，不回退成全站统计。
- `today/7d/30d` 使用上海自然日，近 7/30 天包含今日；`all` 查询全部留存数据。自定义范围必须同时提供 `from/to`。`YYYY-MM-DD` 按上海时区解释，结束日期包含当天；ISO 时间必须包含 `Z` 或明确时区，作为精确边界。
- 返回 `scope.{from,to,timezone,siteId,range}`，查询为 `[from,to)`，截止当前可观察的秒。趋势分组使用上海日期。返回私有、禁止缓存的响应；CSV 使用相同响应快照，包含范围、时区和转化分析。
- 既有 `downloads/outcomes/trend` 是服务端记录的**请求级**统计，重试和 Range 会产生多个请求；`completed` 保留兼容键，表示请求成功。`uniqueVisitors` 保留兼容键，实际为去重来源 IP，不等同于独立用户。
- 仪表盘的 `today.downloads.total` 和分站排行使用直链下载会话，和统计中心的 `downloads.total` 一致。`today.downloads.full_transfers` 对应 `downloads.fullTransfers`，按成功发送整文件的请求计数。
- `siteRanking` 返回所选范围的各站点数据，含无请求的站点。默认按整文件传输次数、直链请求数降序，最后按站点 ID 升序。请求成功率为 `completed / total`，没有请求时为 null。页面可改按请求数、成功率、外部跳转、兑换成功或发送字节排序。CSV 按页面当前顺序导出全部匹配站点。
- `redirects` 单独统计 GitHub 和网盘跳转。兼容字段 `today.downloads.by_channel` 和 `redirectChannels` 保留各类事件明细，包括签发与失败事件，不能直接相加作为下载量。
- `redeems.success` 统计本期签发且关联兑换码的票据，过期和撤销不改变签发结果。`redeems.failed` 统计已记录的兑换失败事件，`total` 为两者之和。免费领取按 `free_quota_grants.ticket_id` 去重，仪表盘的 `today.free_grants` 对应统计中心的 `freeDirect.grants`。
- 站点健康的 `release_count` 只计算所属项目的公开正式版和预发布版，不含草稿。全局 `overview.releases` 仍为后台所有版本总数。
- `conversions.funnel` 以所选时间内首次访问教程的会话为队列，按本站、匿名浏览会话、教程去重。阶段为 `visits/clicked/issued/started/succeeded`，后续行为只观察至窗口结束。领取按 Ticket 关联服务端核销，重放不改写原归因；重试和 Range 不增加阶段人数。
- 整文件请求成功要求已知正文件大小、非 Range、服务端成功且发送字节不少于文件大小。HEAD、零字节响应和单个分段成功不算整文件完成；也不宣称浏览器已保存文件。
- `conversions.guides` 按整文件成功会话数排序，最多 20 篇，访问不足 10 个会话标记样本少；保留访问时的教程标题。GitHub/网盘另计跳转会话，不计入直链成功。
- `conversions.freeDirect` 按所选时间内领取的链接去重。`expiredUnused` 为截至期末已过期且未发起请求；`pendingUnused` 为仍有效且未发起；`unusedRate=expiredUnused/settled`，只对已过期链接计算，无到期样本时返回 null。
- `conversions.failures` 按窗口内发起并已确认失败的请求汇总，下载尝试与旧版会话回退去重，保留重试的请求级失败次数。
- 兑换码渠道按本期发行的码统计截至期末已发生的核销，不用生命周期 `used_count` 回填历史范围；选择站点时核销和流量也限定该站点。该表是发行渠道表现，不是财务 ROI。

教程访问由页面实际挂载后上报，仅接受本站已发布教程；普通预取、预览和已识别的爬虫不计入。服务器签发 30 分钟匿名会话 Cookie，数据库只保留按站点 HMAC 的会话摘要，不保存原始 Cookie。统计连接的锁等待设为 50ms，采集或归因失败不阻断页面跳转和下载。漏斗从新版开始采集，历史数据不补造。

迁移 `0022` 增加 `conversion_visits`、Ticket/渠道事件的归因引用和索引。下载尝试留存与下载会话设置对齐；教程会话保留到下载会话和事件两者中更长的留存窗口，清理时将旧归因引用置空。


迁移 `0023` 为 `download_tickets(code_id, created_at, site_id)` 添加组合索引，加快按发行渠道查询核销记录。

网页端下载和广告事件按入队时间统计，每类最多暂存 100,000 条。满 500 条立即调度写入，低流量时等待约 1 秒。网关按节点保存下载统计，每批在同一事务中写入下载会话与事件。

两端先写独立的 SQLite 队列，业务库提交成功后才移除。进程重启时自动重放，沿用原事件编号和时间，避免重复计数。写库失败从 100 毫秒开始退避，最长 30 秒。单条数据约束或格式错误每小时重试，连续失败 3 次后隔离。队列已满或入队失败仍可能丢失新事件，分别查看 `cncopy_event_dropped_total` 和 `event_writer_dropped_total`。

## 网关调度与告警

- 网关每 30 秒通过同机直写或 `POST /api/router/metrics` 上报。HTTP 方式使用 `Authorization: Bearer <GATEWAY_INTERNAL_TOKEN>`，携带 `node_id`、可选的 `endpoint` 和布尔值 `healthy`。旧客户端省略健康字段时按正常处理。手动禁用的节点不会因心跳重新启用。
- `GET /api/router` 只返回已启用、地址有效、心跳和最新健康指标都在 60 秒内的节点。同秒上报按指标 ID 取最新值。返回 `recommended` 与 `nodes`，每节点包含 `weight`。没有可调度节点时返回 HTTP 503 和 `{"error":"no_healthy_nodes","nodes":[]}`。响应禁止缓存。
- 后台 `GET /api/nodes` 的 `health` 为 `disabled/offline/stale/unhealthy/ready`，`routable` 还检查节点地址。后台 `GET /api/alerts` 的 `alerts` 包含 `source/status/severity/summary/detail`、累计触发次数和各阶段时间，`enabled` 与 `configured` 分别表示外发总开关和是否配有通知渠道。
- `POST /api/alerts/alertmanager` 接受带 Bearer 密钥的 Alertmanager 通知，单次最多 500 个有效事件。按 fingerprint 或稳定排序后的标签识别同一告警，只有显式 `resolved` 才关闭对应监控事件。平台巡检按独立快照判断恢复，二者互不清除。
