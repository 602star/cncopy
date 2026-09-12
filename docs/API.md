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
| POST | `/api/redeem` | 兑换码 → 下载 Ticket（HMAC 校验 + 状态机） |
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
| GET / PUT | `/api/sites/[id]/content` | 站点中文内容读取 / 写入 |
| GET | `/api/sites/[id]/export` | 导出站点定义包（`<domain>.site-bundle.json`） |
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
