# 运维 Runbook

> 依据 `V1_IMPLEMENTATION_PLAN.md` §25.4 的至少覆盖场景。V1 数据层统一为 SQLite 单文件
> (M11 起生产与本地一致)。

## 1. GitHub rate limit(429)

- 现象:github-sync 日志出现 `upstream_rate_limited` 或 GitHub 429;项目
  `consecutive_failures` 上升。
- 处理:
  1. 确认 `GITHUB_TOKEN_PUBLIC` / `GITHUB_TOKEN_PRIVATE` 是否配置且未过期。
  2. 等待指数退避(`backoff` 5min 起,封顶 1h);不要手动高频重试。
  3. 若为私有仓,确认 `source_auth_mode` 与 token 匹配。
- 恢复:下次 `next_sync_at` 到期自动重试;成功后 `consecutive_failures` 清零。

## 2. Release removed / 404

- 现象:某 release 状态流转为 `SUSPECTED_REMOVED`。
- 处理:系统会 5min 内快速复查;确认上游已删除则转为 `REMOVED`,公开站自动隐藏。
  不手动删除 DB 记录。

## 3. Download disk / cache 水位

- 网关按 `CACHE_ROOT` 所在文件系统的可用空间预留缓存。默认高水位为 80%，预留不足时普通冷下载可能直接回源（`X-Cache: BYPASS`），要求先校验完整文件时可能返回 503 并退还预占。先检查 `df -h "$CACHE_ROOT"` 和网关指标。根盘长期超过高水位时，优先将缓存迁到空间充足的独立卷。
- 现象:`CACHE_ROOT` 磁盘占用超 70/80/90%(M7 已接入 `/metrics` 的 `cache_disk_ratio`)。
- 处理:缓存为可丢弃数据,可安全清理 `CACHE_ROOT` 下 partial/对象;服务按需回源重建。
- 注意:不清理控制 DB(`DATABASE_URL`)。

## 4. Cache corrupted / digest mismatch

- 现象:digest 校验失败,缓存未进入 READY(M7 已实现:`digest_errors` 指标 + 告警)。
- 处理:删除对应 cache 对象与 partial,下次请求回源重建;绝不手动把 partial 标 READY。

## 5. Gateway crash loop

- 现象:下载网关反复退出。
- 处理:看结构化日志 JSON 的 `service=download-gateway`;检查 `GATEWAY_DATABASE_URL`
  / `TICKET_SIGNING_SECRET`(缺失会快速失败退出并记录 `config_error`)、`CACHE_ROOT`/
  `CACHE_META_DB` 可写、控制库连通。

## 6. SQLite / DB unavailable

- 现象:web/admin `/api/health` 返回 `db: down` 与 503。
- 处理:确认 `data/cncopy.db` 文件存在且可写(单节点共享文件);恢复 DB 后 web/admin 自动
  恢复。期间 web/admin 依赖 DB 的页面会 5xx,网关缓存 HIT 不受影响。
- **部署边界**:控制库为 SQLite 单文件,`web` / `admin` / `download-gateway` / `github-sync`
  必须**同机**共享同一份本地文件。禁止把 `DATABASE_URL` / `GATEWAY_DATABASE_URL` 指向
  NFS/SMB/UNC 网络路径(SQLite 锁语义在网盘文件系统上不可靠)。网关启动会拒绝 UNC 路径
  (报错指向本节;确需放行用 `ALLOW_REMOTE_SQLITE=1`)。若需跨机多节点,须另建数据面
  (只读元数据同步 / 内部元数据 API + 事件 sink),属 V2 架构项。
- **中文内容目录同机约束**:`content/sites/**` 是后台在线编辑直接写文件的内容源,
  `web` 节点读它做 SSR。扩容多个 `web` replica 时,该目录必须与 SQLite 走同一份
  **共享/同步卷**(或改为内容入 DB),否则会出现 A 节点改内容、B 节点读旧文件的内容
  漂移。单机部署与 SQLite 同机天然满足此约束。

## 6.1 站点内容「入 DB」迁移与回滚

- **现状(V2)**:站点中文内容已双轨——DB `site_contents`(主事实源,按 `site_id` 存
  `content_json`)+ 文件系统 `content/sites/<slug>/site-content.json`(回滚副本)。
  - 读:DB 优先,缺行/损坏/迁移未应用时回退文件系统;
  - 写:后台「内容编辑」保存时双写 DB + 文件系统。
- **首次迁移**:应用 `0006` 迁移后,执行 `pnpm site:content-backfill` 把存量 JSON 导入
  `site_contents`。幂等(重跑会以文件覆盖 DB,视为收敛到最近回滚副本)。
- **回滚方案**:若需退回纯文件系统,停写者后清空 `site_contents` 表即可——web/admin
  读路径会自动回退文件系统,无需改代码。
- **多副本上线**:迁移后 `web` replica 读 DB 而不再依赖共享内容卷;但「回滚副本」的
  文件写仍要求单写者(admin 单实例),否则文件副本与 DB 可能短暂不一致(读路径不受影响,
  以 DB 为准)。

## 6.2 SQLite 连接参数约定

控制库为 SQLite 单文件，由 web/admin（TS，better-sqlite3）与 download-gateway
（Go，modernc.org/sqlite）同机共享。两侧必须使用一致的关键参数，避免锁竞争与
`database is locked`。参数已集中定义，改动任一侧须同步另一侧并更新下表：

| 参数 | TS（`packages/db/src/client.ts`） | Go（`internal/repo/dsn.go`） |
|---|---|---|
| journal_mode | WAL（`db.pragma('journal_mode = WAL')`） | 写连接 `_journal_mode=WAL`（只读连接不设置） |
| foreign_keys | ON（`db.pragma('foreign_keys = ON')`） | 不适用（网关不建约束，仅读/写） |
| busy_timeout | 5000（`db.pragma('busy_timeout = 5000')`） | `_busy_timeout=5000` |
| 只读连接 | 不适用 | `_query_only=1`（Repo） |
| MaxOpenConns | 不适用（better-sqlite3 单连接同步） | 只读 4 / 读写 1 |

约定：

- 一律同机本地文件，禁止 UNC / NFS / SMB（见 §6）。
- 网关对控制库有三类连接：只读 Repo（`_query_only=1`，4 连接）、事件写、ticket
  额度写（读写，各 1 连接）。DSN 统一由 `internal/repo.BuildDSN` 构造。
- 修改任意一侧参数，须同步修改另一侧并更新本表；两侧已各自收敛，避免魔法字符串散落。

## 7. Host routing error / unknown host

- 现象:请求返回 404 而非站点内容。
- 处理:确认 `site_hosts` 中该 hostname 存在且 `enabled=1`、site `status=ACTIVE`;
  平台级 Host(admin/analytics)不会被当作租户解析。

## 8. Redeem abuse / brute force

- 现象:兑换失败率高。
- 处理:已有 per-IP+site 固定窗口限流(429 + Retry-After);生产多实例需换 Redis
  共享限流;必要时后台禁用 batch 或提升 `REDEEM_CODE_PEPPER` 轮换。

## 9. Pan invalid

- 现象:网盘跳转 404。
- 处理:检查 `asset_distributions` 该 PAN 记录的 `status`(需 READY/AUTH_REQUIRED)与
  `url`(仅 http/https);`provider` 决定展示的提取码。

## 10. SEO accidental noindex

- 现象:站点从搜索结果消失。
- 处理:检查 `sites.seo_json` 的 `allow_gptbot`/`allow_oai_searchbot` 与 `robots.txt`;
  确认敏感路径之外未被 disallow;sitemap 只含 canonical 公开 URL。

## 11. Secret rotation

- 涉及:`SESSION_SECRET`、`ADMIN_PASSWORD`、`REDEEM_CODE_PEPPER`、
  `TICKET_SIGNING_SECRET`、GitHub Token。
- 处理:轮换后重启对应服务;`REDEEM_CODE_PEPPER` 轮换会使旧码失效(码以 HMAC 存储),
  需重新发码;`TICKET_SIGNING_SECRET` 轮换会使旧 Ticket 失效(10min TTL 内影响可控)。

## 12. 完整备份与恢复

后台「运维 → 立即备份」和「设置 → 定时备份（仅数据库）」生成的在线快照只包含控制库。维护任务按 `backup.interval_hours` 执行，按 `backup.retention_days` 清理数据库同目录下 `backups/cncopy-auto-*`，不清理手动、导入或完整备份。

### 自动完整备份

在「设置 → 备份」单独开启「定时完整备份」，默认关闭。调度器独立于常规巡检，每 5 分钟检查一次，到期后执行，默认间隔 24 小时。内嵌或独立维护进程需要 Python 3.9+ 及 sqlite3、fcntl 标准库（Linux 或 macOS）。新构建的管理端和维护容器已在镜像配置中加入 Python，旧镜像只替换应用包时需另行确认运行环境。

- 常驻维护进程和后台内嵌维护都自带完整备份调度。使用 systemd 时安装并启用 `cncopy-full-backup.timer`，保留原来的 `cncopy-maintenance.timer`。使用 cron 时另设每 5 分钟执行 `pnpm --filter @cncopy/maintenance backup-once`，原有 `run-once` 只做常规巡检。
- 输出默认位于控制库同目录的 `full-backups/`，容器中为 `/data/full-backups`。通过 `FULL_BACKUP_DIR` 自定义时，确保后台和维护任务访问同一持久化目录，且服务账号有读写权限。该目录应与手工备份分开。
- 每次运行会获取目录锁，检查可用空间，打包文件后在独立临时目录演练恢复。演练会重新读取 SHA256 清单，解压站点和上传文件，检查 SQLite 完整性及本地资产引用，不停止服务或替换在线数据。成功后写入 `verified.json`、发布目录并按保留策略清理。为新归档及解压预留至少两倍源数据量和额外余量，保留的旧备份另计。
- 在「运维」查看最近演练成功的时间、目录名和大小。未到期巡检只检查文件存在性和大小。可在宿主机执行 `python3 -B deploy/scripts/snapshot.py verify <完整快照目录>` 再次演练。该命令需能在快照的父目录创建临时目录。
- 数据库快照或完整备份执行失败会在「告警中心」产生严重告警。完整备份子进程超时为一小时，失败后下次独立调度重试。开启后调度心跳或应完成的恢复演练逾期 15 分钟、执行超时都会触发告警。监控后台的 `cncopy_full_backup_problem` 可在维护进程停机时发现异常。外发通知沿用已有设置。维护进程完全停机时需依靠外部监控发现。备份仍需按部署策略复制到异机。

### 后台恢复数据库快照

「运维 → 快照列表 → 恢复」仅替换控制库。需 Python 3.9+、sqlite3 和 fcntl。操作前确保所有服务都已升级到同一版本，避免同时发布、导入或修改站点及文件。为临时快照、安全副本和 SQLite WAL 预留磁盘空间。大库建议在低流量窗口操作，写入等待超时的请求可能需要重试。

1. 后台检查数据库结构、迁移记录、外键、完整性和本地下载资产的路径、大小与摘要。版本不一致时先在隔离目录升级副本。仍有在途预占时拒绝恢复。
2. 取得 SQLite 写锁后生成 `backups/cncopy-pre-restore-*.db`，在同一写事务中替换数据、检查结果并记录审计。失败时自动回滚。若网络中断，请先核对审计记录和安全副本再决定是否重试。
3. 恢复成功后管理员需重新登录。控制库的 `PRAGMA user_version` 用于区分恢复前后的统计事件，请勿手动改写。旧事件在队列消费时移至隔离区，禁止向新库重放。离线替换数据库仍需按下节停写和隔离队列。

### 手工备份与正式恢复

手工备份在宿主机运行，需要 Python 3.9+ 和 sqlite3、fcntl 标准库。脚本读取进程环境变量，相对路径基于仓库根目录。默认使用 `data/cncopy.db`、`content/sites`、`data/uploads` 和 `backups`。使用生产 Compose 时请按宿主机实际挂载路径设置，例如以下命令在仓库根目录执行。

```bash
export DATABASE_URL=file:./deploy/docker-compose/data/database/cncopy.db
export CONTENT_SITES_DIR=./deploy/docker-compose/data/content/sites
export UPLOAD_ROOT=./deploy/docker-compose/data/uploads
export COMPOSE_FILE=./deploy/docker-compose/compose.prod.yml
export BACKUP_DIR=/srv/cncopy-backups
bash deploy/scripts/backup.sh
```

- 每个快照目录包含合并业务库和统计库的 SQLite 在线快照 `cncopy.db`、`content-sites.tar.gz`、`uploads.tar` 和 SHA256 清单 `manifest.json`。包含上传图片，跳过 `.tmp-*` 和缓存，不打包仓库的 `.env`。数据库可能含敏感配置，需限制访问并另存异机。如需自行调度可使用外部定时任务，默认保留最近 14 份和最近 4 个自然周各一份，可用 `KEEP_DAILY` 和 `KEEP_WEEKLY` 调整。
- 快照按顺序读取数据库和文件。大量发布或批量上传时建议暂停内容写入。归档内的本地下载文件会按数据库引用核对项目、大小及已有 SHA256，校验失败不发布快照。
- 恢复前确认目标路径和可用空间。运行 `bash deploy/scripts/restore.sh "$BACKUP_DIR/实际时间戳"`。脚本在临时目录校验清单、SQLite 完整性和上传文件，随后停止所选 Compose 项目正在运行的写入服务，整体替换对应目录和数据库，最后只启动先前运行的服务。未设置 `COMPOSE_FILE` 时使用 `deploy/docker-compose/compose.yml`。
- 非 Compose 部署先手动停掉所有写入者和网关，使用 `RESTORE_OFFLINE=1 bash deploy/scripts/restore.sh <快照目录>`，确认成功后再启动。恢复会保留同目录下的 `.pre-restore.*` 副本，替换失败会尝试回滚。检查站点、图片与本地下载后再清理副本。旧版目录及单独 `.db` 不覆盖现有上传目录，缺少被引用文件时拒绝恢复。
- 手工和定时完整备份都要求站点内容目录存在。遇到目录缺失先核对挂载路径，避免用空目录覆盖真实内容。快照校验包含 SQLite 外键检查，带有新版发布索引的库还会校验 FTS。
- 完整恢复后管理员需要重新登录。快照里的在途下载会标记为中断，未完成的额度预占会立即到期。启动后检查维护任务是否回收，必要时运行 `pnpm --filter @cncopy/maintenance quota-once`，避免手动重复返还。
- 演练命令为 `python3 -B deploy/scripts/snapshot_test.py`，只使用临时文件和测试库。

## 13. 健康检查

- Web:`GET /api/health`;Admin:`GET /api/health`;Gateway:`GET /healthz` `/readyz` `/metrics`。
- readyz 已实现(M7):校验 cache root 可写 / cache.db(SQLite)可用 / 控制库可连 /
  必要配置齐全,任一失败返回 503 + 原因。
- **指标端点(V3)**:web/admin 新增 `GET /api/metrics`(Prometheus 文本格式),暴露
  HTTP 请求量/延迟、SQLite 慢查询、大表行数、缓存/队列水位。仅作内网监控,反向代理
  **不对外暴露**该路径(与 §15 一致)。

## 14. nginx / CSP / CORS

- 反代与安全头模板见 `deploy/nginx/`(站点→web、后台→admin、下载→gateway)。
- CSP 统一在 `security-headers.conf` 注入;接入自托管 Umami 时把 `<UMAMI_HOST>` 替换为
  实际域名,否则删除 `script-src`/`connect-src` 对应来源,避免误伤统计脚本。
- CORS 默认同源不输出 `Access-Control-*`;确需跨域时按该文件内注释显式开启。

## 15. 监控/告警

- Prometheus 抓取与告警规则模板见 `deploy/monitoring/`(GatewayDown / readyz 失败 /
  缓存盘 >90% / digest / upstream errors)。
- readyz 探活告警依赖 blackbox_exporter;未部署时删除 `gateway-readyz` job 与对应告警。
- **Alertmanager(V2)**:`deploy/monitoring/alertmanager.yml` 为通知路由模板,将上
  述 Prometheus 告警路由到通用 Webhook(替换 `<WEBHOOK_URL>`)。`docker-compose.monitoring.yml`
  已包含 alertmanager 服务;Prometheus 已通过 `alerting.alertmanagers` 指向它。
### 告警中心

在后台「系统 → 告警中心」查看平台巡检与 Alertmanager 事件。即使外发关闭或没有配置渠道，仍可查看当前故障和近 30 天最近恢复的 100 条记录。每个问题按独立标识跟踪，再次发生时更新原记录。

| 巡检项 | 触发条件 |
|---|---|
| 下载失败率 | 单站近 15 分钟有效请求至少 20 次，排除用户中断和无结果记录。失败率达到 10% 警告，达到 30% 严重 |
| 网关异常 | 启用的节点心跳超时、指标过期或健康检查失败。新节点保留 60 秒上报时间 |
| 缓存盘 | 使用率达到 90% 警告，达到 95% 严重 |
| 网盘 | 明确失效或管理员标记失效，停用后移出巡检 |
| 项目同步 | 连续失败至少 3 次 |
| 兑换码库存 | 批次总量至少 10 枚且可用比例低于 10% |

「设置 → 告警通知」控制外发，支持 Webhook、SMTP 和 Bark。相同问题送达后 30 分钟内不重复提醒，升级为严重时立即通知。已通知的问题恢复后单独发送恢复消息。外发全部失败时，仍在触发的告警会在下次上报或巡检时重试。维护任务默认每 5 分钟运行，网盘巡检在告警计算前执行。

### 多节点故障切换

1. 每个节点配置唯一 `NODE_ID`，`NODE_ENDPOINT` 填写 Nginx 能访问的 HTTP 地址，如 `gateway-a:3458`。可留空并在后台设置地址。保持下载域名与 Host 透传，所有候选节点必须能读取同一份票据和对应文件。不要跨主机挂载 SQLite 数据库。
2. 同机部署使用 `NODE_SELF_REPORT=true`。HTTP 上报时关闭同机直写，配置 Web 服务的 `METRICS_REPORT_URL`（路径为 `/api/router/metrics`）和双方一致的 `GATEWAY_INTERNAL_TOKEN`。指标上报不复制票据、控制库或文件。
3. 在 Nginx 主机配置 `deploy/nginx/download-routed.conf.template` 和独立的 `gateway-upstream.conf`。确认 Python 3、curl 和 nginx 在执行路径中。每 30 秒运行一次 `bash deploy/scripts/router-update.sh http://web:3456/api/router /etc/nginx/conf.d/gateway-upstream.conf`，按实际部署替换地址和路径。默认单节点 `download.conf` 不会自动切换。模板仅连接 HTTP 节点，跳过 HTTPS 地址。
4. 检查后台「节点」和 `GET /api/router`。节点健康以每个节点的最新上报为准。心跳或指标超过 60 秒、健康检查失败、排水期间或手动禁用时，节点不再进入下一轮配置。恢复后自动加入。切换适用于新请求和响应头发送前的失败，已传输的数据流无法迁移，需用原链接重试或续传。
5. 网络错误、异常响应保留上一次配置，Nginx 校验或重载失败时恢复原文件。路由明确报告全离线时停止分配，Nginx 返回 502。用 `bash deploy/scripts/router-update.test.sh` 可离线验证配置生成和回滚。

### Linux 下载压测、故障切换和恢复演练

在专用测试机的仓库根目录执行。准备 Node.js 22、pnpm、Go 1.26.6 或更高版本、Python 3.10+（SQLite 需支持 FTS5）、util-linux、iproute2、OpenSSL 和 Nginx。最后一条命令需要创建网络和挂载命名空间的权限，可在测试机上用 root 执行。为 `TMPDIR` 预留至少 1 GiB，并为 512 MiB 的临时缓存盘及并发进程留出可用内存。

```bash
pnpm install --frozen-lockfile
mkdir -p apps/download-gateway/bin
(cd apps/download-gateway && CGO_ENABLED=0 go build -o bin/gateway ./cmd/gateway)
SOAK_SECONDS=60 bash deploy/scripts/gateway-drill.sh apps/download-gateway/bin/gateway
```

可用 `NGINX_BIN` 指定 Nginx 可执行文件的绝对路径。脚本仅在独立网络内运行临时 HTTPS 源站、Nginx 和网关，使用新建的数据库、上传目录及缓存盘。演练会强制终止临时网关、填充临时缓存盘并破坏和恢复测试文件。临时目录在退出时清理，需留档时请保存标准输出和错误输出。

默认执行冷、热下载、断点续传、主备切换、限流、排水、上游异常、高水位、额度回收和完整恢复。设置 `SOAK_SECONDS` 为 1 至 3600 会追加 128 和 256 并发的代理下载，再以 32 并发持续下载指定秒数。记录吞吐和 P95，同时核对扣次、结束记录、事件、成功会话四项均等于预期下载数。检查故障恢复后没有残留在途记录。演练会故意制造一次校验失败的恢复，最终以退出码 0 和 `DRILL PASS` 为准。

若出现 `download_attempt_finish_failed`，检查控制库写锁等待和磁盘延迟。若出现连接重置，核对 Nginx 的 `worker_connections` 和进程文件描述符上限，代理请求会同时占用客户端和上游连接。

### 代理重试与带宽调度

先执行 `pnpm --filter @cncopy/db migrate`，确认已包含迁移 0027，再更新前台、后台、维护进程和所有网关。从 0025 或更早版本升级时，0026 需要为历史统计表创建唯一索引，大表需预留维护时间和磁盘空间。更新下载域名 Nginx 配置，以 `proxy_set_header X-Cncopy-Download-Id $request_id;` 覆盖外部同名头。再为每个网关设置 `GATEWAY_RETRY_PROXY_CIDRS` 并重启。只填写执行上述覆盖的直接代理地址，避免信任整个内网或客户端来源。默认为空，此时每次 GET 单独扣次。同一代理请求在 60 秒内用同一票据、Host 和 Range 切换网关只扣一次，包括最后一次额度。撤销、过期仍然生效。HEAD 不扣，用户重新发起请求会生成新编号。各进程须使用同一份本机 SQLite 控制库、相同票据密钥和独立的缓存目录。

GET 先预占票据的一次请求额度。正常发送文件、已发出文件数据后客户端断开都计次。上游中断、完整性校验失败或服务端错误会返还本次预占，不改变兑换码核销结果。最后一次预占期间刷新页面会保留下载凭证，等待结算后再决定是否允许重试。网关每 10 秒续期，距最后一次成功续期 45 秒后可回收，仅返还给有效票据。

常驻维护和后台内嵌维护每 15 秒独立检查在途额度。systemd 部署安装并启用 `cncopy-quota-recovery.timer`。其他部署可独立定期执行 `pnpm --filter @cncopy/maintenance quota-once`。仅运行常规巡检时回收会延迟到下一次巡检。每轮最多处理 1,000 个预占，多个调度进程并发执行不会重复返还。网关指标 `ticket_reserved_total`、`ticket_confirmed_total`、`ticket_refunded_total` 分别记录预占、确认和主动返还，后台 `cncopy_ticket_recovered_total` 记录异常回收。关注 `ticket_settlement_errors_total` 和 `origin_idle_timeouts_total`。上游读取正文连续等待超过 `GATEWAY_ORIGIN_IDLE_TIMEOUT`（默认 45 秒）会取消回源并释放资源。

下载和广告统计在控制库旁使用 `.web-download.db`、`.web-ad.db` 和 `.gateway-<节点哈希>.db` 后缀的独立队列。目录须持久化且允许写入，每个网关使用唯一且稳定的 `NODE_ID`。通过 `cncopy_event_buffer_depth` 和 `event_writer_queue_depth` 查看积压。快照只包含已写入统计库的数据。正式恢复脚本停写后将原队列及日志移至对应的 `.pre-restore.*` 安全副本，防止旧事件污染恢复后的数据库。手动替换控制库时也需先停写并隔离这些文件。

在「运维 → 统计事件队列」查看待写入数量、最早入队时间、隔离数量与错误原因。队列文件首次启动自动升级，旧记录可能缺少入队时间。临时锁冲突走退避重试。单条约束或格式错误每小时重试，连续失败 3 次后转入隔离表，不再占用待写入名额。修复原因后点击「重放隔离事件」，每次最多重放 100 条且不超过剩余容量，原事件编号保持不变。隔离表仍会占用磁盘空间。

网关统计队列打开失败时每 30 秒尝试恢复。此时票据校验与扣次继续工作，无法入队的统计会丢失。关注 `event_writer_degraded` 和 `event_writer_dropped_total`，检查目录权限与磁盘空间。控制库不可写时仍拒绝下载。

在「节点」填写各节点实际最大带宽（Mbps）。网关在传输过程中累计下行字节，路由按两次不同时间的上报差值计算使用率。首次采样、计数器回退或间隔超过 90 秒时显示未知。有效上报值优先。负载达到 60%、80%、95% 时调度权重分别降至原值的 75%、50%、10%，未知时按 50% 处理，四舍五入且最低为 1。后台配置的原权重保持不变。通过 `router-update.sh` 更新 Nginx 后才影响后续流量。

### 续传与下载完整性

客户端应保存响应中的强 ETag，续传时携带 `Range` 和 `If-Range`。网关将 SHA256 统一为带双引号的小写十六进制值。弱校验器、日期或版本不匹配时退回整文件，客户端收到 200 后应从头写入。匹配时网关先验证整文件，再按范围返回 206。没有 `If-Range` 的普通单段请求在冷缓存时仍直接传输，网关核对上游返回的起止位置、总长和分段长度。

默认模式边回源边传输，保留最后一个数据块到大小和摘要检查结束。校验失败时若尚未发送正文则返回 502，已经开始传输则中断连接。客户端应丢弃未通过校验的部分文件。

需要在发送首字节前验证文件时，设置 `GATEWAY_STRICT_INTEGRITY=true` 并重启所有候选网关。启动前确认每个资产都有可信的 SHA256。严格模式也检查缓存和本地上传文件，增加磁盘读取及首字节等待时间。大文件应相应调整代理超时。没有有效摘要时返回 503，不扣减 GET 额度。摘要校验的可靠性取决于控制库中摘要的来源。

用户下载和预热共享进程内空间预留，按 80% 高水位限制新缓存。没有已知长度时按单文件上限（默认 5 GiB）保守预留，读取过程中继续检查实际大小。空间不足时跳过预热，普通整文件下载转为 `BYPASS`，严格下载和带有效版本的续传返回带 `Retry-After` 的 503。通过 `cache_reservation_denied_total` 查看预留失败计数。多个网关共用物理磁盘时，进程之间无法共享尚未落盘的预留量，应分别配置磁盘或配额。

### 缓存换版与预热

下载、并发等待和预热使用相同的缓存检查。来源地址、文件名、所属版本、上游资产编号或大小改变时切换缓存键，摘要不匹配、文件缺失或截断会重新回源。旧键由过期和磁盘水位清理。可按 `asset:<ID>` 清除该资产的所有版本。若上游在所有元数据和摘要都没有变化的情况下替换内容，仍需等待过期或主动清除。

在目标网关设置 `CACHE_PREWARM_ENABLED=true` 并重启该网关。默认关闭，开启会消耗额外回源流量和缓存盘空间。每 5 分钟在缓存清理后检查一次。仅处理活跃公开项目的 GitHub 稳定版，跳过本地上传、草稿和预发布。最近 24 小时至少有 3 张不同票据成功整文件下载的资产进入候选，同时为热门项目最近 24 小时发布的稳定版优先选择一个文件。

每轮最多尝试 3 个文件，按声明大小合计不超过 256 MiB。已有有效缓存、正在下载或回源、CPU 降载、网关不可用或预计写入后磁盘达到 80% 时跳过。预热逐个执行，单文件最多 45 秒，使用现有来源限制、大小和摘要校验，不计下载请求或消耗票据。查看网关 `/metrics` 的 `prewarm_success_total`、`prewarm_errors_total` 与 `origin_bytes`。如需停止，关闭开关后重启网关，无需清空已有缓存。

### 15.1 web/admin 指标(新增)

`web` / `admin` 各自暴露 `GET /api/metrics`(Prometheus 文本格式),由
`packages/observability` 包统一实现,指标前缀 `cncopy_`。**仅内网可抓取**,反向代理
(nginx)不得对外暴露该路径(鉴权策略为纯网络隔离,无 token)。

| 指标 | 类型 | 含义 |
|---|---|---|
| `cncopy_http_requests_total` | counter | HTTP 请求量(service/method/route/status) |
| `cncopy_http_request_duration_seconds` | histogram | 请求延迟 |
| `cncopy_http_inflight_requests` | gauge | 当前并发请求 |
| `cncopy_sqlite_queries_total` | counter | SQL 执行次数(service/op) |
| `cncopy_sqlite_query_duration_seconds` | histogram | 单条 SQL 耗时 |
| `cncopy_sqlite_slow_queries_total` | counter | 超过阈值的慢查询 |
| `cncopy_sqlite_locked_total` | counter | 锁竞争错误(busy timeout 耗尽) |
| `cncopy_sqlite_db_size_bytes` | gauge | DB 文件大小(main/wal/shm) |
| `cncopy_sqlite_table_rows` | gauge | 大表行数(后台采样) |
| `cncopy_rate_limit_keys` | gauge | 进程内限流 store 键数 |
| `cncopy_site_cache_entries` | gauge | 站点解析缓存条目 |
| `cncopy_event_buffer_depth` | gauge | 事件缓冲待 flush 深度 |
| `cncopy_sync_jobs` | gauge | 同步任务队列深度(按状态) |

- 慢查询阈值默认 **100ms**,可在后台「设置 → 可观测性与数据留存」在线调整
  (`observability.sqlite_slow_query_ms`),由采样循环热更新;`SQLITE_SLOW_QUERY_MS`
  env 兜底。
- 大表行数与 DB 文件大小为**后台采样**(默认 60s),不在 scrape 请求路径同步 COUNT,
  避免拖慢抓取。

### 15.2 SQLite 慢查询 / 锁竞争排查

- **现象**:`cncopy_sqlite_slow_queries_total` 上升,或 `cncopy_sqlite_locked_total` 上升。
- **原因**:better-sqlite3 单连接同步执行,慢查询会阻塞 Node 事件循环;锁竞争多为
  web/admin 与 gateway 写连接、或 web 与 admin 多写者短暂争用。
- **处理**:
  1. 看结构化日志 `service=observability` 的 `slow_query` 事件(`duration_ms` / `sql` 脱敏),
     定位慢 SQL 与 `op` 标签。
  2. 检查是否缺索引(大表 COUNT 采样会暴露 `cncopy_sqlite_table_rows` 异常增长)。
  3. 确认 `busy_timeout`(5000ms)两侧一致(见 §6.2),WAL 是否被长期持有
     (`cncopy_sqlite_db_size_bytes{file="wal"}` 持续增大 → checkpoint 滞后)。
  4. 清理下游:download_events / download_sessions 由维护任务按留存天数清理(见 §15.3)。
- **告警**:`SQLiteSlowQueries` / `SQLiteWALGrowth` / `TableRowsHigh`。

### 15.3 大表留存清理

- 维护任务新增 `prune-download-events` / `prune-download-sessions`,按留存天数删除
  `created_at` 超窗口的行。
- 留存天数默认 **90 天**,后台「设置 → 可观测性与数据留存」在线调整
  (`observability.download_event_retention_days` / `observability.download_session_retention_days`);
  env `MAINTENANCE_EVENT_RETENTION_DAYS` / `MAINTENANCE_SESSION_RETENTION_DAYS` 兜底。

### 15.4 gateway 进程运行时占用(CPU / 内存)

web/admin 由 `packages/observability` 提供 Node 进程默认指标;gateway 现在也暴露**进程级**占用,
用于回答「这个进程用了多少 CPU / 内存」,并支撑 CPU 自适应限流的排障(`GET /metrics`,
命名与 Node 侧 `process_*` 对齐,便于跨服务对照):

| 指标 | 类型 | 含义 |
|---|---|---|
| `process_cpu_percent` | gauge | 采样窗口(5s)内进程 CPU 占用率 0-100(-1=尚未完成首次采样) |
| `process_cpu_seconds_total` | counter | 进程启动以来累计 CPU 时间(秒) |
| `process_resident_memory_bytes` | gauge | 进程常驻内存(RSS / Windows 工作集);平台不支持时不输出该行 |
| `process_resident_memory_supported` | gauge | 1=平台支持 RSS 采样,0=不支持 |
| `process_start_time_seconds` / `process_uptime_seconds` | gauge | 启动时间 / 运行时长 |
| `go_goroutines` | gauge | 当前 goroutine 数 |
| `go_memstats_heap_alloc_bytes` / `go_memstats_sys_bytes` | gauge | Go 堆占用 / 运行时向 OS 申请总量 |
| `download_concurrency_limit` / `download_concurrency_in_use` | gauge | 下载并发上限(-1=不限)/ 已占用槽位 |
| `cpu_throttled` | gauge | 1=CPU 自适应降级中(并发上限已缩减) |

- **采样方式**:后台每 5s 一次,与限流决策共用同一套平台实现(Windows `GetProcessTimes` +
  `K32GetProcessMemoryInfo`;Linux `getrusage` + `/proc/self/statm`)。抓取路径只读内存缓存值,
  不做 syscall,不占用下载主路径。
- **落库与展示**:同一份数值每 30s 随同机直写写入 `gateway_metrics.cpu_percent` /
  `memory_bytes`,在后台「节点管理」列表(CPU / 内存 列)与「指标」历史弹窗查看趋势;
  自动注册路径(`POST /api/router/metrics`)同样接受这两个字段,`-1` 归一为 `NULL`。
- **CPU 归一说明**:累计 CPU 时间按 `GOMAXPROCS` 折算为 0-100%,与默认降级水位(80%)同量纲,
  多核不会虚高。
- **告警**:`GatewayProcessCPUHigh`(>85% 持续 10 分钟)、`GatewayCPUThrottledLong`(降级持续
  30 分钟)、`GatewayProcessMemoryHigh`(RSS >1GiB 持续 15 分钟)。
- 大表 `download_events` 行数由 `cncopy_sqlite_table_rows` 观测,超过 100 万行触发
  `TableRowsHigh` 告警。

### 15.5 web / admin 自身进程占用(后台页面可见)

后台「可观测性」页与控制台均展示各服务**自身进程**的占用。

| 指标 | 类型 | 含义 |
|---|---|---|
| `cncopy_process_cpu_percent{service}` | gauge | 采样窗口(5s)内进程 CPU 占用率 0-100,按核心数归一 |

- **为何需要同机直写**:web 与 admin 是各自独立的 Node 进程,prom-client registry
  天生隔离 —— admin 页面**读不到** web 的进程指标。因此每个服务把自己最近一次占用
  写入控制库 `service_metrics`,admin 统一读取(与网关节点同一思路)。
- **采样与展示**:进程内每 5s 采样一次(仅内存读取,开销可忽略),并以同一节奏写入
  `service_metrics`,因此页面数据最多滞后 5 秒(与页面刷新节奏一致),「上报」列超过
  3 分钟会标黄。
- **首个样本不发布**:CPU 占用率是增量指标,首个样本只填充基准、尚无采样窗口。采样器
  会跳过它,从第二个样本(约 5 秒后)开始发布 —— 避免页面上先出现一行 CPU 为「—」的
  数据。因此服务刚重启时,该行会晚几秒出现,但一出现就是完整的。
- **表结构**:每服务只保留最新一行(`service` 唯一),是当前水位而非时间序列,
  无需保留策略。
- **CPU 归一说明**:与 gateway 一致,按核心数归一到 0-100(如 16 核机器上跑满 1 核
  显示 6.25%),因此可与网关节点的 CPU 列直接对照。
- **事件循环延迟**:`monitorEventLoopDelay` 的直方图每次读完即重置,读数只反映最近
  一个采样窗口;不重置会退化成进程生命周期均值。该值是 better-sqlite3 同步慢查询
  卡住事件循环的直接信号。取值均不可用时写入 `NULL`,不用 0 冒充「占用为零」。
- **排障**:若「服务进程占用」表为空,先确认迁移已应用(`service_metrics` 存在)与
  各服务是否已启动过一轮观测循环(冷启动首个 tick 会立即写入一行)。

## 16. 站点定义包导入失败

- 现象:后台「导入站点」或 `pnpm site:import` 报 `validation_failed` / `409 conflict`
  或内容文件写失败。
- 处理:
  1. `validation_failed`:按返回的 `details`(path/message)逐条修正 bundle;未知字段、
     错误枚举、缺字段都会在此拦截。可用 `pnpm site:template` 重新生成模板对照。
  2. `schema_version 不支持`:bundle 版本与当前实现不匹配,重新用模板生成。
  3. `409 conflict`:project.key / site.domain / site.slug 已存在——换 key 或改用
     `--on-conflict update` 覆盖更新(保留现有 status)。
  4. 内容文件写失败(DB 已提交):`content/sites/<slug>/` 权限/磁盘问题,修复后重新
     `site:import` 幂等重跑即可(DB 幂等,内容重写)。
- 注意:导入的新站默认 DRAFT,不会自动上线;需后台「健康检查」通过后发布为 ACTIVE。
  导入不删除 bundle 未列出的 host;精确复刻需额外 `reconcile_hosts`。

## 17. 手动上传资产（自托管文件）

- **机制**:后台「发布管理」新建 MANUAL 版本(`releases.source='MANUAL'`,
  `github_release_id IS NULL`)后上传文件,落盘于 `UPLOAD_ROOT`(默认
  `./data/uploads/{projectId}/{32hex}{ext}`)。资产 `browser_download_url` 存为
  `local://{projectId}/{fileName}` 内部标记,**不对外暴露**;公开站不渲染
  「GitHub 官方直链」按钮。下载仍走兑换码 → Ticket → 网关 `/d/{ticket}`(gated),
  网关识别 `local://` 直接读本地磁盘(不进 GitHub 回源、不走缓存),响应带
  `X-Cache: LOCAL`。
- **同机约束**:`UPLOAD_ROOT` 必须与 `cncopy.db`、网关缓存同机共享同一份**本地**
  文件系统,禁止 NFS/SMB(与 SQLite 同机约束一致);admin 写、网关读需指向同一路径。
- **上传/删除**:
  - 上传:`POST /api/releases/[id]/assets`(raw 二进制流,`X-File-Name` 头),超
    `UPLOAD_MAX_BYTES` 返回 413 并清理临时文件;先写文件后写 DB,落库失败回滚文件。
  - 删除:仅手动资产(`github_asset_id IS NULL`)可删,同时清理两表行 + 磁盘文件;
    GitHub 资产由同步器管理,后台不可删。
  - 每次上传/删除均写审计(`release.upload_asset` / `release.delete_asset`)。
- **失败模式**:网关读不到 `UPLOAD_ROOT` 或文件缺失时返回 410(`LOCAL_FILE_MISSING`),
  不 panic、不影响其它资产;手动资产删除后,既有未过期 Ticket 再下载得到 410(资产已不存在)。
- 上传文件包含在第 12 节的完整备份中。仅恢复数据库快照无法找回丢失的文件。

## 18. 迁移文件（migrations/meta）提交约定

- `packages/db/migrations/` 下的迁移 SQL 与 `migrations/meta/_journal.json`、
  `migrations/meta/XXXX_snapshot.json` 由 `drizzle-kit generate` 一并生成，必须**随同一次提交**
  （SQL + meta snapshot + journal），避免团队各自生成导致 meta 冲突。
- 修改 schema 的流程：改 `packages/db/src/schema/*` → `pnpm --filter @cncopy/db generate`
  → 核对生成的 SQL 与 meta 差异 → 一起提交 → `pnpm --filter @cncopy/db migrate` 应用。
- 若出现 `_journal.json` 冲突：以 `generate` 重新生成并确认迁移链一致后再提交，勿手工
  编辑 journal / snapshot。

## Docker 安装与版本切换

1Panel 可[直接粘贴生产模板](../README.md#1panel-直接部署)。使用交互式安装脚本时，从同一 GitHub Release 下载 `install.sh` 和 `compose.prod.yml` 放在同一目录，执行 `sudo bash install.sh`。镜像标签去掉开头的 v。公开 Release 可留空只读令牌，GHCR 镜像是否可匿名拉取取决于包的可见性。已完成 Docker 登录可跳过用户名。升级时留空镜像标签会沿用原有 `.env` 中的标签，输入新标签则更新该项。升级或回滚后，启动器会在运行满 35 秒并通过健康检查后确认任务完成。

- 脚本安装用 `bash deploy/scripts/install.sh`，需要支持 `up --wait --wait-timeout` 的 Compose v2。仅启用核心服务时检查 Admin 和 Web。启用下载服务时还会检查网关的 `/readyz`。本地 Compose 的三个服务共用根目录 `.env` 的 `TICKET_SIGNING_SECRET`。
- 安装器自动补齐 `CARD_DERIVATION_SECRET` 和 `CARD_SIGNING_SECRET`。备份并妥善保管安装目录的 `.env`，有未发放库存时不要更换派生密钥。GeoLite2 数据库由部署者按需自行放到生产安装目录下的 `data/database/`，不随源码分发。
- 发布前在 GitHub Actions 设置 `UPDATE_SIGNING_PRIVATE_KEY`，必须与 `deploy/runtime/update-public-key.pem` 匹配。新实例可用 `node scripts/generate-signing-key.mjs` 生成独立密钥对。只提交公钥，私钥离线备份。老实例轮换公钥时须先让验证端信任新公钥。签名缺失或密钥不匹配会中止发布。
- 生成的版本标签须与镜像中的 `APP_VERSION` 匹配，所有服务使用同一提交构建。切换镜像前备份数据库、上传目录和内容，在安装目录修改 `IMAGE_TAG`，然后执行 `docker compose -f compose.prod.yml pull` 和 `docker compose -f compose.prod.yml up -d --wait --wait-timeout 180`。只启用前后台时在 `.env` 设置 `UPDATE_REQUIRE_GATEWAY=0`。
- 首次使用新版启动器（旧卷无 `image-id`）会启用所选镜像内的完整版本。迁移前核对标签，以免覆盖后台选中的较新版本。相同镜像版本和提交重启时保留后台升级或回滚结果。更换任一标识会切换完整快照。老版本仅含 Admin 的残缺快照不可回滚。回滚代码不会自动还原数据库。
