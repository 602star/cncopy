# 多站点中文软件分发平台

一套核心代码承载多个已获授权的软件中文站:通过 HTTP `Host` 解析 `site_id`,共享 Site Engine、Admin、GitHub Release 元数据同步、网盘分发、兑换码高速直链、SEO/AI Search、统计与广告。数据层由 SQLite 业务库和统计库组成，本地与生产一致。

> 架构事实源: [`docs/AI_DEVELOPMENT_SPEC.md`](docs/AI_DEVELOPMENT_SPEC.md)
> 实施规格: [`docs/V1_IMPLEMENTATION_PLAN.md`](docs/V1_IMPLEMENTATION_PLAN.md)
> 开发完成报告: [`docs/V1_COMPLETION.md`](docs/V1_COMPLETION.md)
> 验收清单: [`docs/V1_ACCEPTANCE.md`](docs/V1_ACCEPTANCE.md)
> 运维手册: [`docs/RUNBOOK.md`](docs/RUNBOOK.md)
> 文档索引: [`docs/INDEX.md`](docs/INDEX.md)

## 环境要求

| 工具 | 版本 |
| --- | --- |
| Node.js | 24 LTS（本地、CI 与镜像统一主版本） |
| pnpm | 通过 `package.json` 的 `packageManager` 字段锁定 |
| Go | 1.26.x(仅 `apps/download-gateway` 需要) |
| SQLite | 唯一数据层(better-sqlite3,本地与生产一致,无需 DB 服务器) |
| Docker | 可选，本地编排使用 Docker Compose 2.24.4 或更高版本 |

> **部署约束**:业务库与统计库使用同一台机器上的本地磁盘，`web` / `admin` / `download-gateway` / `github-sync`
> 必须共享同一个数据库目录。禁止将 `DATABASE_URL` / `GATEWAY_DATABASE_URL`
> 指向 NFS/SMB 等网络共享路径(SQLite 锁语义不可靠);网关启动时会拒绝 UNC 路径
> (可用 `ALLOW_REMOTE_SQLITE=1` 显式豁免)。多节点需另行设计数据面。
> 同理,手动上传资产目录 `UPLOAD_ROOT`(admin 写、网关读)也必须与上述数据同机共享
> 同一份本地文件系统,禁止跨机网络共享。

## 目录结构

```
apps/
  web/                 # Next.js 多站点前台(首页/下载/更新日志/安装/FAQ + Host 解析 + SEO + /go 渠道重定向)
  admin/               # Next.js 后台(鉴权 + Project/Site/Host CRUD + audit)
  download-gateway/    # Go 下载网关(高速直链数据面)
    cmd/gateway/       # 入口(main.go)
    internal/gateway/  # 核心(server 装配/缓存/下载/限流/指标)
    internal/repo/     # 控制库访问(DSN 构造 + 只读 Repo)
    internal/contract/ # 跨语言契约常量(codegen 枚举 + HMAC 对拍)
contracts/             # TS/Go 跨语言契约(codegen 生成 enums/redeem/ticket)
packages/
  shared/              # 枚举 / 错误码 / DTO / 结构化日志 / 资产分类 / Host 归一化纯逻辑 + codegen 契约生成物
  db/                  # Drizzle schema + migrations + typed client + settings/logs/search/site-content/backup(纯数据访问)
  services/            # 核心业务逻辑(广告 / 兑换码 / 分发)
  config/              # 平台级环境变量配置(类型化 + 启动校验)
  site-resolver/       # Host → site 权威解析(DB 组装 ResolvedSite,去重 slug/ALIAS 301)
  site-config/         # 多租户站点配置模型(ResolvedSite / SEO / 品牌 / Umami 分析)
  site-bundle/         # 站点定义包 import/export/validate(一键建站)
  seo/                 # robots.txt / sitemap / llms.txt 生成
  ui/                  # 共享设计系统组件(Card / Badge / Button / Input / Skeleton)
content/
  sites/               # 各站点中文内容(结构化 JSON,SSR 服务端读取)
workers/
  github-sync/         # GitHub Release 元数据同步(条件请求 + upsert + removal)
  seo-submit/          # IndexNow/百度主动提交(Release 新增/更新时 best-effort 推送)
  maintenance/         # 平台级维护任务(过期数据清理等)
deploy/docker-compose/ # core(web+admin，内嵌迁移和维护) / download(gateway) profiles
.github/workflows/     # CI
```

## 快速开始

```bash
# 1. 安装依赖(首次)
pnpm install --frozen-lockfile

# 2. 准备环境变量
cp .env.example .env
# 编辑 .env，配置 DATABASE_URL、SESSION_SECRET、ADMIN_PASSWORD、TICKET_SIGNING_SECRET 和 REDEEM_CODE_PEPPER

# 3. 执行迁移 + seed(默认写入仓库根 data/cncopy.db,自动创建)
pnpm --filter @cncopy/db migrate
pnpm --filter @cncopy/db seed

# 4. 启动服务
pnpm dev
```

`pnpm dev` 和一键启动脚本会实际打开内存 SQLite 检查原生模块。切换 Node.js
版本导致 `NODE_MODULE_VERSION` 不匹配时，会自动执行 `pnpm -r rebuild better-sqlite3`
并重新检查；修复失败会显示错误并停止启动。

每次运行 `pnpm dev` 或一键启动脚本时，都会先对 `DATABASE_URL` 指向的 SQLite 数据库执行待应用的迁移。迁移失败会中止启动。只有一键脚本首次创建数据库时才会自动写入演示数据。拉取新版后，如果开发服务已经在运行，可在仓库根目录运行 `pnpm dev:prepare` 补齐迁移，再刷新页面。

启动后健康检查:

- Web:`GET http://localhost:3456/api/health`
- Admin:`GET http://localhost:3457/api/health`
- Gateway:`GET http://localhost:3458/healthz`

`pnpm dev` 和一键启动脚本会在 Go 和 `TICKET_SIGNING_SECRET` 可用时一起启动网关。网关与两端使用同一 `DATABASE_URL`，默认将本地缓存写入仓库的 `cache/`。仅开发前后台时使用 `pnpm dev:core`。切换启动方式前先停止原服务，避免端口冲突和同一数据库上重复调度。

## 常用命令

所有命令通过根 `package.json` 的 scripts 提供,是跨平台的正式入口;Unix/CI 环境下也可用 `make`(见 `Makefile`)。

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 启动 Web、Admin 和可用的 Go 网关，Next.js 热更新 |
| `pnpm docker:up` / `pnpm docker:down` | 在本地构建并启动生产模式三服务 / 停止并保留数据 |
| `pnpm version:check` | 检查工作区版本并显示当前源码对应的版本和提交 |
| `pnpm build` | 构建全部应用 |
| `pnpm lint` | ESLint 检查 |
| `pnpm typecheck` | TypeScript 类型检查 |
| `pnpm test` | 运行测试 |
| `pnpm verify` | 本地完整 CI(lint+typecheck+test+build,等价 GitHub Actions) |
| `pnpm --filter @cncopy/db migrate` | 应用数据库迁移 |
| `pnpm --filter @cncopy/db generate` | 依据 schema 生成新迁移 |
| `pnpm --filter @cncopy/db seed` | 写入演示 Project/Site/Host |
| `pnpm --filter @cncopy/db verify:m4` | M4 多站点/跨站隔离运行时验收 |
| `pnpm --filter @cncopy/services verify:m5` | M5 Distribution 重定向/跨租户运行时验收 |
| `pnpm --filter @cncopy/services verify:m6` | M6 兑换码并发/事务/范围/TTL 运行时验收 |
| `pnpm --filter @cncopy/services verify:m9` | M9 广告投放/事件/跨租户运行时验收 |
| `pnpm --filter @cncopy/db verify:backup` | 备份/恢复运行时验收(快照→销毁→还原) |
| `pnpm --filter @cncopy/github-sync sync` | 同步到期项目的 GitHub Release 元数据 |
| `pnpm site:template -- --out <file>` | 生成站点定义包空模板(供 AI 填充) |
| `pnpm site:validate -- <file>` | 校验站点定义包 JSON(导入前门禁) |
| `pnpm site:import -- <file> [--on-conflict error\|update]` | 导入站点定义包,一键建站 |
| `pnpm site:export -- <domainOrId> [--out <file>]` | 导出站点定义包 |
| `pnpm --filter @cncopy/site-bundle test` | 站点定义包单测(schema + round-trip) |
| `pnpm --filter @cncopy/site-bundle verify:site-bundle` | 站点导入/导出运行时验收 |

## 部署

### 开发环境一键启动

| 平台 | 命令 |
|------|------|
| Windows (cmd) | 双击 `scripts\start.cmd` |
| Windows (PowerShell) | `.\scripts\start.ps1` |
| Linux / macOS | `bash scripts/start.sh` |

首次运行自动完成：创建 `.env` → 安装依赖 → 数据库迁移 → seed 数据 → 启动服务。

### 生产部署 (Linux)

```bash
# 一键部署（构建 + 迁移 + seed + 安装 systemd 服务 + 生成 nginx 配置）
bash deploy/scripts/deploy.sh --services --nginx

# 启动服务
sudo systemctl start cncopy-web cncopy-admin cncopy-gateway

# 或使用脚本管理
bash deploy/scripts/start-services.sh    # 启动
bash deploy/scripts/stop-services.sh     # 停止
```

详见 [`deploy/systemd/README.md`](deploy/systemd/README.md)。

### Docker 生产安装

Linux 生产安装使用 [install.sh](deploy/scripts/install.sh) 与 [compose.prod.yml](deploy/docker-compose/compose.prod.yml)。生产数据分为 `data/`、`cache/` 和 `backups/`。后台启动时自动将旧版数据库拆分为 `data/database/cncopy.db` 和 `data/database/analytics.db`。详见[升级、备份与恢复](docs/DOCKER_STORAGE.md)。

### 1Panel 直接部署

1. 在 1Panel 新建编排，将 [compose.prod.yml](deploy/docker-compose/compose.prod.yml) 全文粘贴后启动。需要 Docker Compose 2.24.0 或更高版本。新项目无需创建 `.env`、上传脚本或填写环境变量。默认从 `ghcr.io/602star` 拉取 `latest`，私有镜像需在面板配置仓库凭据。
2. 新部署的初始账号和密码均为 `admin`。首次登录后请立即修改密码，再开放外部访问。已有数据库密码、`.env` 中的 `ADMIN_PASSWORD` 和旧版初始密码文件按此顺序优先使用。
3. 在同机反向代理中将 Web、后台、下载分别指向 `http://127.0.0.1:3456`、`http://127.0.0.1:3457`、`http://127.0.0.1:3458`。默认仅本机可访问。只部署前后台时设置 `UPDATE_REQUIRE_GATEWAY=0`。

旧版已有 `database/` 的安装，请先备份并停止原编排，在原目录换用新版生产模板和配套镜像。一次性服务 `storage-init` 会把旧目录迁入 `data/`，成功退出后启动后台。保留所有原目录、已有的 `.env` 和自定义配置。主密钥和私有仓库凭据迁移后分别位于 `data/runtime/.app-secret` 和 `data/secrets/release_read_token`。更早的命名卷安装见[迁移说明](docs/DOCKER_STORAGE.md)。

### 版本与发布

发布前先修改根 `package.json` 的版本，运行 `pnpm version:sync` 同步工作区，再用 `pnpm version:check` 检查。发布标签或手动输入的版本必须与工作区一致。生产实例是否已升级需单独核对。

- 本地源码默认使用根 `package.json` 的版本。提交号独立显示。本地 Docker 同时比较源码摘要，避免同一次提交反复构建时继续运行旧文件。
- 发布工作流从 Git 标签或手动发布输入读取版本，向签名更新包和三个镜像传入同一版本与提交号。手动构建指定版本时，可显式传入 `APP_VERSION` 和 `APP_COMMIT`。
- 查看 Web、Admin 的 `/api/health` 和网关的 `/healthz` 返回的 `version`、`commit`，与后台「系统更新」核对。在线更新或回滚后以启动时选定的运行目录中 `meta.json` 为准。

### 本地 Docker 构建与开发

```bash
pnpm docker:up
pnpm docker:down
```

本地 Compose 继承生产模板的服务配置，使用本地镜像和独立的 runtime 命名卷。默认绑定回环地址，Admin 自动迁移并运行维护与同步任务，Web 和网关只读挂载运行目录。开发机不挂载生产 Release 凭据。源码热更新模式不挂载 runtime，不支持在线切换版本。

`pnpm docker:up` 优先使用根目录 `.env`。管理员密码、会话密钥、票据密钥或兑换码 pepper 留空时，脚本会在本机生成 `.env.docker.local`，并且只用其中对应的缺失项。此文件不进入 Git 或镜像。若数据库中已有管理员密码，仍以数据库为准。需要开发模式与 Docker 共用登录和票据时，请在 `.env` 配置相同的本地凭据。

Docker 中业务库为 `/data/cncopy.db`，统计库为 `/data/analytics.db`，Admin 上传和 Gateway 读取均使用
`/data/uploads`，对应宿主机仓库的 `data/`。站点内容共享挂载到 `/app/content`，
对应仓库的 `content/`；Web 只读，Admin 写入的文件副本在容器重建后仍保留。
可通过 `CNCOPY_DATA_DIR`、`CNCOPY_CONTENT_DIR` 指定宿主机绝对目录；自定义内容目录
首次使用前需复制仓库 `content/` 的内容。直接运行镜像时，内置内容仍可用。

Web/Admin 镜像使用完整 monorepo 依赖构建，并通过
`scripts/prepare-standalone.mjs` 组装独立运行目录：包括 `server.js`、追踪依赖、
`public`、`.next/static`、站点内容和仓库根标记。构建会检查 SQLite 原生模块、
后台 GeoIP 数据及邮件运行文件是否存在。

验证方式：

- `pnpm verify:standalone`：构建两应用，在源码目录外使用临时数据库验证独立运行、登录、内容和静态资源。
- `bash deploy/scripts/smoke-docker.sh`：Linux 上构建全部镜像，以临时数据验证迁移、上传目录互通、内容持久化及容器重建；需要 Docker Compose、Node.js 24 和空闲的 3456/3457/3458 端口。

上述两项已接入 CI。Docker 冒烟脚本保留临时目录用于排错，不使用工作数据库。

## 环境变量

见 `.env.example`。**禁止提交任何真实 Secret**。当前消费项:`DATABASE_URL`(本地为 SQLite 文件路径,如 `file:./data/cncopy.db`)、`SESSION_SECRET`、`ADMIN_PASSWORD`;`GITHUB_TOKEN_PUBLIC`/`GITHUB_TOKEN_PRIVATE` 用于 GitHub 同步(私有仓/限流);`UPLOAD_ROOT`/`UPLOAD_MAX_BYTES` 用于后台手动上传资产(admin 写、网关读,须同机),其余为后续里程碑占位。

## CI

GitHub Actions(`.github/workflows/ci.yml`)对 push 与 PR 运行:

1. JS:`pnpm lint` → `pnpm typecheck` → `pnpm test` → `pnpm build`
2. Go:`go test ./...` → `go vet ./...` → `go build ./...`
3. Migration smoke test:迁移(SQLite)→ seed → backup → 启动三服务健康检查

### v0.0.1 升级到 v0.0.2

v0.0.2 的 Docker 镜像已内置联合验收及恢复控制程序。使用旧镜像的安装需先更新一次启动脚本，旧版启动器只检查 Admin。直接升级旧启动器会在迁移前被阻止。

保留 v0.0.1 镜像、原有配置和数据卷时，从 v0.0.2 标签取出 `deploy/runtime/bootstrap-entrypoint.sh` 和 `deploy/runtime/runtime_control.py`，放入安装目录下的 `runtime-v2/`，给 shell 脚本执行权限。在生产 Compose 中给 admin、web、gateway 的 volumes 各添加以下挂载。

```yaml
      - ./runtime-v2/bootstrap-entrypoint.sh:/app/bootstrap-entrypoint.sh:ro
```

仅 admin 再挂载控制程序。

```yaml
      - ./runtime-v2/runtime_control.py:/app/runtime_control.py:ro
```

在安装目录执行 `docker compose -f compose.prod.yml --profile download up -d --wait`，随后在后台「系统更新」操作。仅部署前后台时省略 `--profile download`，并在 .env 中显式设置 `UPDATE_REQUIRE_GATEWAY=0`。安装脚本按选择自动设置此项。将来三个镜像都换成 v0.0.2 或更高版本时，应移除上述临时挂载，使用新镜像内置的启动脚本。

- 启动约 35 秒后，Admin 联合检查各服务实际启动目录、版本元数据摘要、重启代次及健康接口。连续两次通过才标记完成，约 120 秒仍未通过会标记失败。验收超时不会强制覆盖数据或切回旧代码。
- 手动回滚会核对目标版本所有迁移的时间戳和 SQL 摘要、实际表和索引定义、SQLite 完整性与外键。默认保留数据库，检查不通过时禁止保留当前库回滚。启动崩溃时自动切回旧版也受兼容性检查保护。
- 仅可选择与该安装目录关联且摘要和结构验证通过的升级前快照。管理员再次确认后，服务停止读写，系统先在容器内 `/data/backups/pre-restore-*.db` 保存保护快照，再恢复 SQLite。快照之后的数据库写入将丢失，上传文件、站点文件和环境配置不会一起回退。恢复操作仅适用于本机单实例 SQLite，操作前应先停止其他独立写入程序。
