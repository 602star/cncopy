# HTTP API 参考

> 路由实现位于 `apps/web/app/**`（前台）与 `apps/admin/app/**`（后台）。
> admin 除登录 / 告警 webhook 外均需会话鉴权（`SESSION_SECRET` 签名 cookie）。
> 统一响应风格由 `apps/admin/lib/api.ts` 的 `defineApi` / `defineIdApi` 骨架提供。

## Web 前台（公开）

### 站点与 SEO

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/health` | 健康检查（db 状态） |
| GET | `/api/site` | 当前 Host 的站点基础数据（Host 解析 + 多租户） |
| GET | `/api/search` | 站内搜索（固定窗口限流 + 结果缓存） |
| GET | `/sitemap.xml` | 站点地图（可索引 release / 长尾文章） |
| GET | `/robots.txt` | 爬虫规则 |
| GET | `/llms.txt` | LLM 友好站点说明 |
| GET | `/feed.xml` | RSS/Atom 更新订阅 |

### 下载授权与渠道

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/redeem` | 兑换码 → 下载 Ticket；支持 `Idempotency-Key` 防重复核销 |
| POST | `/api/free-ticket` | 免费领取直链；支持 `Idempotency-Key` 防重复扣配额 |
| POST | `/api/download/status` | `{ticket, asset_id}` 查询凭证余量与下载请求状态，不扣额度 |
| GET | `/go/github/[assetId]` | GitHub 官方渠道跳转（记录事件 + 302） |
| GET | `/go/pan/[distributionId]` | 网盘（PAN）渠道跳转（防开放重定向 / 跨租户） |
| GET | `/go/ad/[placementId]` | 广告点击跳转（记录 click + 302） |
| POST | `/api/ad/viewable` | 广告可见性事件上报（内存缓冲批量写） |

### 指标与调度

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/metrics` | Prometheus 文本指标（web 进程） |
| GET | `/api/router` | 网关节点调度决策（返回最优节点 endpoint） |
| POST | `/api/router/metrics` | 网关带宽/资源占用指标上报 + 节点自动注册/心跳 |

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
| GET / PATCH | `/api/sites/[id]` | 站点详情 / 更新 |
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
| GET / POST | `/api/releases` | Release 列表 / 新建 |
| GET / PATCH / POST | `/api/releases/[id]` | Release 详情 / 更新 / 资产操作 |
| DELETE | `/api/releases/[id]/assets/[assetId]` | 删除资产 |
| GET / PUT | `/api/releases/[id]/summary` | 按目标站点读取、保存或发布中文摘要 |
| POST | `/api/releases/[id]/summary-draft` | 生成摘要编辑稿，包含原文指纹 |
| GET / POST | `/api/pan-distributions` | 网盘分发列表 / 新建 |
| PATCH / DELETE | `/api/pan-distributions/[id]` | 网盘分发更新 / 删除 |

### GitHub 同步

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/sync/[projectId]` | 手动同步单项目 Release 元数据 |
| POST | `/api/sync/batch` | 批量同步到期项目 |
| GET | `/api/sync/jobs` | 同步任务列表 |
| GET | `/api/sync/jobs/[id]` | 同步任务详情（轮询终态） |

### 兑换码

| 方法 | 路径 | 说明 |
|------|------|------|
| GET / POST | `/api/redeem-batches` | 兑换批次列表 / 新建 |
| GET | `/api/redeem-batches/[id]/detail` | 批次明细 |
| GET | `/api/redeem-batches/[id]/export` | 批次导出 |
| PATCH | `/api/redeem-codes/[id]` | 兑换码更新（禁用等） |
| POST | `/api/redeem-codes/batch-status` | 兑换码批量状态 |

### 广告

| 方法 | 路径 | 说明 |
|------|------|------|
| GET / POST | `/api/ad-campaigns` | 广告活动列表 / 新建 |
| PATCH / DELETE | `/api/ad-campaigns/[id]` | 广告活动更新 / 删除 |
| GET / POST | `/api/ad-placements` | 广告投放列表 / 新建 |
| PATCH / DELETE | `/api/ad-placements/[id]` | 广告投放更新 / 删除 |
| GET | `/api/ad-slots` | 标准广告位列表 |
| PATCH | `/api/ad-slots/[key]` | 广告位开关等配置 |

### 统计 / 观测 / 日志

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/dashboard` | 经营 Dashboard 聚合 KPI |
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
| GET / POST | `/api/backup` | 快照列表 / 创建在线快照 |
| GET | `/api/backup/[name]` | 下载指定快照文件 |
| POST | `/api/backup/import` | 上传 `.db` 快照落为一条快照 |
| POST | `/api/backup/restore` | 从快照恢复（`{ name }`） |
| GET / POST | `/api/sessions` | 在线会话列表 / 操作 |
| POST | `/api/preview-token` | 为站点签发有时效的预览令牌 |

### 告警

| 方法 | 路径 | 说明 |
|------|------|------|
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
- `/api/download/status` 返回 `valid/reason/expires_at/remaining_requests/state/outcome/is_range` 等字段。状态为 `ready/preparing/transferring/ended/failed/unknown`。这是服务端请求状态，不代表浏览器已保存完整文件；Range 请求单独标记。网关状态写入失败不影响文件传输，失去心跳显示 unknown。
- 当前标签页用 sessionStorage 恢复未过期凭证，恢复前重新校验站点、资产与余量；不保存明文兑换码。状态查询与 HEAD 探测不计作下载会话。
