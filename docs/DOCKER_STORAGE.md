# 生产 Docker 存储、恢复和 SQLite 容量评估

1Panel 直接部署时以编排目录为根目录。脚本默认安装目录为 `/opt/cncopy`。生产环境使用 `compose.yml`，旧命令中的 `compose.prod.yml` 是指向它的软链接。生产模板默认启用下载服务，安装脚本根据选择在 `.env` 设置 `UPDATE_REQUIRE_GATEWAY` 为 1 或 0。在安装目录运行 `docker compose ps` 即可查看启用的服务。

## 从旧版升级

- **已有顶层 `database/` 的生产安装**。先做完整备份，停止旧服务和独立写入进程。1Panel 在原编排目录换用新版 `compose.prod.yml` 和配套镜像，保留原有的端口、凭据和自定义配置。脚本安装可在原安装目录使用新版安装器。无需手动搬移文件。
- **只使用后台在线更新**。新版本首次启动会自动拆分数据库。在线更新无法改变宿主机的绑定挂载，旧目录仍能使用，下一次用新版编排重建时会自动归并。
- **更早的命名卷布局**。如果主库位于 `data/cncopy.db` 且 runtime 是 Docker 命名卷，新版安装器会调用下方的命名卷迁移工具，也可单独执行预检。新模板检测到旧库时会中止，以免误建空站。

一次性服务 `storage-init` 关闭网络，只在初始化时挂载安装目录。它检查目录冲突和旧进程锁，把 `database`、`content`、`runtime`、`uploads`、`logs`、`secrets` 在同一文件系统内移到 `data/` 下。原有 `backups/` 和 `cache/` 保持原位。迁移可重复执行，两边都有内容时会停止，需先核对文件。请使用专用安装目录。

后台在启动前执行迁移 0039，先提交统计库副本，再切换主库。主库保存业务、下载凭证、额度、登录记录和操作审计。统计库保存系统日志、服务和网关指标、广告、搜索、转化访问、下载事件和下载会话。大库升级需为统计库副本、索引和 WAL 预留空间。迁移中断后原地重启即可重试。两库按安装标识配对，发现缺失或不匹配会停止启动，请恢复完整备份，避免新建空库覆盖历史。

## 挂载与权限

| 宿主机目录 | 容器内路径 | Admin | Web | Gateway |
|---|---|---|---|---|
| data/database | /data | 读写 | 读写 | 读写 |
| data/uploads | /data/uploads | 读写 | 只读 | 只读 |
| backups | /data/backups | 读写 | 不挂载 | 不挂载 |
| data/content | /app/content | 读写 | 只读 | 不挂载 |
| data/runtime | /app/runtime | 读写 | 只读 | 只读 |
| cache | /var/cache/release-gateway | 不挂载 | 不挂载 | 读写 |
| data/logs | /data/audit-archive | 读写 | 不挂载 | 不挂载 |
| data/secrets | /run/secrets | 只读 | 不挂载 | 不挂载 |

- `data/database/` 包括业务库 `cncopy.db`、统计库 `analytics.db`、事件缓冲库、SQLite 的 WAL 与共享内存文件，以及启动标记和锁。三个进程都可以修改主库。文件挂载权限不提供数据库表级隔离。请使用同一机器的本地磁盘。
- 宿主机可看到 `data/database/uploads`、`data/database/backups` 等空挂载点。实际数据位置见上表。前台和网关以只读空文件系统遮挡备份和归档子路径。不要把敏感文件另存到 `data/database/`。
- `backups/full/` 保存通过整站备份流程生成的数据库、站点内容和上传文件。后台数据库备份与升级快照位于 `backups/`。CLI 恢复前保存的副本放在 `backups/safety.pre-restore.*`。
- `data/logs/` 用于维护任务的审计归档，需运行支持 `AUDIT_ARCHIVE_DIR` 的新版维护程序。运行日志仍由 Docker 的 local 驱动轮转，查看时使用 `docker compose logs --tail 200`。系统日志表随统计库备份。
- 管理员密码、用户名和会话密钥在生产 Web 与 Gateway 的环境中置空。各服务仍从同一 .env 加载其他配置，避免在此文件存放无关凭据。
- 本地开发编排保留 `data/` 及原有库路径，限制上传、备份与归档子目录，并支持 `CNCOPY_CACHE_DIR`。生产安装使用独立顶层目录。

## 迁移更早的 Docker 命名卷

需要本机 Linux Docker Engine、Compose v2 和带 SQLite 的 Python 3.9+。迁移工具读取 Docker 的本地卷挂载点。在仓库根目录使用以下命令，或将同一发行版的工具与新版模板放在安装目录以外的同一目录。先检查再执行，执行时会短暂停止业务服务。

```bash
sudo python3 deploy/scripts/migrate-storage.py --root /opt/cncopy
sudo python3 deploy/scripts/migrate-storage.py --root /opt/cncopy --apply
cd /opt/cncopy
sudo docker compose ps
sudo bash data/tools/check-mounts.sh docker compose
```

保留原安装的运行中容器、配置与镜像供预检。请先结束升级、下载和独立写库任务。默认要求旧服务健康、当前镜像未被替换、目标目录不存在且有足够空间保存副本。自定义配置有冲突时可使用 `--template /path/to/custom.yml` 指定已同步本机定制项的新版模板。

迁移会停写，使用 SQLite 备份 API 复制并校验主库及各缓冲库，复制运行目录与缓存，按原镜像重新建容器，等待健康检查并核对实际版本。可捕获的复制或启动错误会触发旧编排恢复。原 Docker 命名卷保留，旧库、旧 .env 和旧编排在 `backups/legacy-*/`。这个目录含密钥，勿公开上传。只在确认新版运行正常且已有独立备份后再按保留策略清理。直接恢复旧目录会丢失切换后的写入。

## 备份与搬迁

请使用新版工具。后台备份、升级快照和整站备份都将两库合并为一份可移植的 SQLite 文件。整站恢复后由后台启动流程重新拆库，在线恢复直接写回两库。只复制业务库会遗漏全部统计。SQLite WAL 不保证跨库断电原子性，恢复期间请勿强行断电，保留恢复前的保护快照。

在安装目录执行。在线备份通过 SQLite 备份 API 读取已提交事务，随后归档并校验站点和上传文件。业务文件与数据库之间没有跨文件系统事务，搬迁时应暂停发布、上传和业务写入。

```bash
sudo env CNCOPY_INSTALL_DIR="$PWD" python3 data/tools/snapshot.py backup
sudo env CNCOPY_INSTALL_DIR="$PWD" python3 data/tools/snapshot.py verify backups/full/YYYYMMDD-HHMMSS
```

确认要替换当前数据库、站点和上传文件后，才执行以下恢复命令。恢复时会停止正在运行的 Compose 写入服务，保护副本与原文件需位于同一文件系统。

```bash
sudo env CNCOPY_INSTALL_DIR="$PWD" python3 data/tools/snapshot.py restore backups/full/YYYYMMDD-HHMMSS
```

迁移到新机器还需单独保护并复制 `.env`、`data/secrets/`、编排文件、`data/runtime/`（保留软链接）、工具及本机额外挂载，如旧镜像的启动脚本。当前完整备份不包含这些文件，也不包含缓存及未合并的事件队列。需要保留待处理事件时应先排空队列，或停机后完整迁走整个安装目录。不能直接在线复制裸 `cncopy.db`。缓存可以重建。

## 何时评估 PostgreSQL

SQLite WAL 支持并发读写，同一数据库文件一次只能有一个写者。先看**主库提交事务的频率、写锁等待和积压**。广告曝光、下载请求、缓存命中与主库事务数量之间没有固定比例。多个事件可合并成一次提交，一次兑换也可能触发多次写入。

### 旧版单库测试机结果

4 核 Linux 测试机，SQLite 3.45.1，WAL、synchronous=NORMAL、5 秒忙等待。通过临时库复用当前 `download_events`、`audit_logs` 表和索引定义，预置 10 万条模拟下载记录。90% 事务写单条审计记录，10% 写 20 条下载记录。每档 3 个写入连接跑 30 秒，8 个连接跑 20 秒。测试未执行 HTTP、鉴权、外键校验、实际兑换流程或生产查询，并且受同机负载与文件系统影响。结果用于估算排队拐点，不能作为服务吞吐承诺。

| 目标写事务/秒 | 3 连接写锁等待 P99 | 3 连接含排队 P99 | 8 连接写锁等待 P99 | 8 连接含排队 P99 |
|---:|---:|---:|---:|---:|
| 250 | 0.23 ms | 22 ms | 0.24 ms | 6 ms |
| 500 | 1.36 ms | 32 ms | 1.63 ms | 14 ms |
| 1,000 | 8.58 ms | 41 ms | 18.64 ms | 55 ms |
| 1,500 | 18.93 ms | 145 ms | 34.02 ms | 201 ms |
| 2,000 | 8.30 ms | 1,110 ms | 53.91 ms | 702 ms |

含排队延迟从计划发起时间算到事务提交，包含线程调度和前序请求积压。两轮均未出现锁超时，最高档仍出现明显排队。脚本只读取源库表结构，在同一安装目录创建临时库并在结束后删除。高负载测试会占用 CPU 与磁盘，建议在同规格测试机复测。

```bash
python3 data/tools/sqlite-capacity.py data/database/cncopy.db --writers 3 --seconds 30 --rates 250 500 1000 1500 2000
python3 data/tools/sqlite-capacity.py data/database/cncopy.db --writers 8 --seconds 20 --rates 250 500 1000 1500 2000
```

### 本项目建议的决策线

以下是本机试验得到的规划建议，不是数据库硬上限。以连续 15 分钟的忙时窗口和真实业务延迟目标复核。实际写入中需区分主库、事件缓冲库及网关缓存库。

1. 主库持续低于 500 笔写事务/秒，关键操作满足延迟要求且没有持续积压时，优先保留 SQLite。
2. 接近 500 笔/秒或写锁等待 P99 超过 10 ms 时，记录真实事务分布、慢查询、锁等待、队列最老事件年龄与合并速度。先减少长写事务、批量写入、错开维护任务。用真实流量模型回放两倍峰值，同时验证备份恢复耗时。
3. 持续接近 1,000 笔/秒时开始 PostgreSQL 兼容验证。若优化后写锁等待 P99 仍超过 20 ms、排队 P99 超过 100 ms 且影响业务，或出现持续锁超时、事件无法排空，优先迁移。无需等到 1,500 笔/秒才开始。
4. 一旦需要多台服务器同时写主库、主从故障切换、按时间点恢复，提前规划 PostgreSQL。数据量增加时，以备份、恢复与查询耗时是否超出目标判断，无需设置固定的 GB、站点数或日活阈值。

评估范围包括 Node 端 Drizzle 和 better-sqlite3、Go 网关 SQL、事务与幂等语义、历史数据校验和备份恢复工具。网关本地缓存仍可保留 SQLite。更换连接字符串无法单独完成迁移。

参考 [SQLite WAL 并发模型](https://sqlite.org/wal.html)、[SQLite 官方选型建议](https://www.sqlite.org/whentouse.html) 和 [PostgreSQL 并发控制](https://www.postgresql.org/docs/current/mvcc-intro.html)。

### 在后台核对容量指标（v0.0.3 起）

登录后台后进入「可观测性」的「SQLite 主库与统计库」。Admin 每 5 秒独立采样，关闭页面后继续采集。趋势保留最近 15 分钟，主库文件大小每 5 分钟留一个基线，最多回看 24 小时。两者都在 Admin 内存中，重启后从头积累。登录后的 `GET /api/observability` 同步提供 `sqlite` 数据。超过 15 秒未收到样本显示不可用。

- 写入速率用 [SQLite WAL 索引](https://www.sqlite.org/walformat.html) 的提交计数差除以采样时间，涵盖三个服务及维护任务对主库的写事务。一笔批量事务只计一次，事件缓冲库独立统计。遇到无法校验的索引、计数倒退、文件切换或长时间断采会跳过该区间。有效采样至少 14 分钟后才按窗口均值提示容量规划。
- 写锁探测由独立的 Python 3 进程执行一次 `BEGIN IMMEDIATE` 后立即回滚，短暂占用写锁。等待预算 50 ms，P99 仅统计成功探测，超时另计。判断业务影响还应检查真实请求耗时和锁失败。Docker 自带 Python 3，裸机需安装带 sqlite3 模块的 Python 3。
- Web 每轮观测（默认 60 秒）原子替换数据库旁的 `cncopy.db.web-metrics.json`，只含时间和数字，可随时重建。Web 与 Admin 查询数、慢查询及锁失败分别从各自进程启动后累计，仅覆盖已接入计时的语句。网关的写事务计入主库曲线，语句耗时未纳入 Node 计时。
- 队列显示待处理、队首入队时长与隔离数，重放的旧事件可能排在队尾。进入「运维」复核最老事件及隔离原因。主库文件增长不含 WAL，结合下方文件大小与备份耗时评估磁盘容量。
