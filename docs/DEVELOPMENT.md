# 开发指南

> 面向本地开发与贡献。环境要求、目录结构与快速开始见 [`../README.md`](../README.md)。
> 架构约束见 [`AI_DEVELOPMENT_SPEC.md`](AI_DEVELOPMENT_SPEC.md)（事实源）与 [`V1_IMPLEMENTATION_PLAN.md`](V1_IMPLEMENTATION_PLAN.md)。

## 1. 环境准备

| 工具 | 版本 | 说明 |
|------|------|------|
| Node.js | 24 LTS | CI 以 24 LTS 为准 |
| pnpm | 由 `packageManager` 字段锁定 | 严格依赖隔离 |
| Go | 1.26.x | 仅 `apps/download-gateway` |
| SQLite | — | better-sqlite3，无需 DB 服务器 |
| Docker | 可选 | 本地编排 / 生产部署 |

## 2. 首次搭建

```bash
pnpm install --frozen-lockfile
cp .env.example .env    # Windows: copy .env.example .env
pnpm --filter @cncopy/db migrate
pnpm --filter @cncopy/db seed
pnpm dev                # web(3000) + admin(3001)，Go 和票据密钥可用时启动 gateway(8080)
```

使用 `pnpm version:check` 查看源码版本。生产模式本地验收用 `pnpm docker:up` 和 `pnpm docker:down`，详见[版本与发布](../README.md#版本与发布)。

一键启动（含自检）也可用 `scripts/start.sh` / `start.ps1` / `start.cmd`。

## 3. Monorepo 与 workspace 依赖方向

`packages/` 按依赖方向分层（禁止反向依赖，方向图见 [`DEPENDENCY_GRAPH.md`](DEPENDENCY_GRAPH.md)）：

```
shared → config / db → site-config → site-resolver → services → site-bundle
                                    ↘ ui ↘ seo
apps/web、apps/admin、workers/* 消费上述包
apps/download-gateway（Go）只读控制库，契约常量经 contracts/ codegen 共享
```

关键约定：

- `@cncopy/db` 是**纯数据访问**（schema + client + 迁移），无业务副作用、无 Node-only 入口泄漏（备份 CLI 独立为 `backup-cli.ts`）。
- 业务逻辑在 `@cncopy/services`；枚举/错误码/DTO 纯逻辑在 `@cncopy/shared`。
- 跨语言契约（枚举 / ticket / redeem）由 `contracts/*.json` codegen 生成，禁止手改生成物。

## 4. 常用命令

所有命令经根 `package.json` scripts 或 `make` 入口。

| 命令 | 说明 |
|------|------|
| `pnpm dev` / `build` / `lint` / `typecheck` / `test` | 开发 / 构建 / 检查 / 测试 |
| `pnpm verify` | 本地完整 CI（lint+typecheck+test+build） |
| `pnpm --filter @cncopy/db generate` | 依据 schema 生成迁移 |
| `pnpm --filter @cncopy/db migrate` | 应用迁移 |
| `pnpm --filter @cncopy/db seed` / `seed:ads-demo` | 写入演示数据 / 广告演示数据 |
| `pnpm codegen:contracts` | 重新生成 TS/Go 契约 |
| `pnpm --filter @cncopy/db verify:m4` | M4 多站点/跨站隔离验收 |
| `pnpm --filter @cncopy/services verify:m5` / `verify:m6` / `verify:m9` | 分发 / 兑换 / 广告运行时验收 |
| `pnpm --filter @cncopy/db verify:backup` | 备份/恢复运行时验收 |
| `pnpm --filter @cncopy/site-bundle verify:site-bundle` | 站点定义包验收 |
| `pnpm e2e` | Playwright E2E（需先 `pnpm e2e:install`） |
| `pnpm site:template` / `site:validate` / `site:import` / `site:export` | 站点定义包工具链 |

## 5. 代码生成与契约

- **契约 codegen**：修改 `contracts/{enums,redeem,ticket}.json` 后运行 `pnpm codegen:contracts`，生成
  `packages/shared/src/contracts.generated.ts` 与 `apps/download-gateway/internal/contract/enums.generated.go`。
  CI 会校验生成物与源文件一致（`git diff --exit-code`）。
- **DB 迁移**：改 `packages/db/src/schema/**` 后 `pnpm --filter @cncopy/db generate`，提交时带上
  `migrations/*.sql` 与 `migrations/meta/*`。

## 6. 测试

- **单元/组件**：各包 `node --import tsx --test`；`apps/web` 用 `vitest run`（根级 `vitest.config.ts`）。
- **覆盖率**：`pnpm --filter <pkg> test:coverage`；`apps/web` 用 `pnpm --filter @cncopy/web test:coverage`（v8 provider）。
  - `apps/web` 已设门槛（`vitest.config.ts` 的 `coverage.thresholds`，低于即 CI 失败），分两层：
    全局兜底（防整体大幅回退）+ 分目录门槛（`apps/web/lib/**`、`apps/web/components/**`，
    单测真正能覆盖的面）。基线取实测值略留余量，补了对应目录的单测后应同步上调。
  - 其余包（node 原生 `--experimental-test-coverage`）目前**只采集不设门槛**：原生门槛参数
    `--test-coverage-lines/branches/functions` 需 Node ≥ 22.8，本地 Node 20 无法取得同口径基线。
    需要收紧时，用 CI（Node 24）一次运行的实测值给对应 `test:coverage` 脚本加参数。
- **E2E**：`pnpm e2e`（`playwright.config.ts` → `e2e/*.spec.ts`），CI 经 `scripts/e2e.sh` 编排（migrate→seed→build→next start）。
  覆盖 admin 登录/运维快照、备份导入导出、前台下载与 Host 隔离、响应式与暗色、兑换码端到端、
  广告投放、数据统计、站点预览令牌、站点定义包导入导出。
- **运行时验收**：`verify:m4/m5/m6/m9/backup/site-bundle` 直接读写 SQLite 做跨租户/并发/事务断言。

## 7. 新增一个 admin CRUD 资源

1. 在 `packages/db/src/schema/<domain>.ts` 定义表，`generate` 迁移。
2. 在 `apps/admin/lib/validation.ts` 定义 zod schema。
3. 在 `apps/admin/app/api/<resource>/route.ts` 用 `defineApi`（集合）与 `[id]/route.ts` 用 `defineIdApi`（单条）实现，
   写操作调用 `writeAudit` 记录审计。
4. 在 `apps/admin/app/(admin)/_nav.ts` 注册菜单 + 新增页面组件。
5. 补充单测（`lib/*.test.ts`）与必要时的 E2E。

## 8. 提交约定

- 遵循 conventional commits：`feat(scope): …` / `fix(scope): …` / `refactor(scope): …` / `test(scope): …` / `docs: …` / `chore: …`。
- scope 示例：`web` / `admin` / `db` / `services` / `shared` / `ui` / `seo` / `gateway` / `deploy` / `ci`。
- 提交前至少 `pnpm lint && pnpm typecheck`；改动契约/schema 时补对应 verify。
- 禁止提交真实 Secret；`.env` 已被 gitignore。

## 9. 类型检查与自动生成文件

- `next-env.d.ts` 由 Next 自动生成，**不纳入版本控制**（见 `.gitignore`）。Next 16 下
  `next dev` 写 `.next/dev/types/...`、`next build` 写 `.next/types/...`，跟踪它会随「跑过 dev 或 build」
  持续产生噪音 diff。首次 `next dev` / `next build` 会自动重建；缺失时 `tsc --noEmit` 仍可正常校验。
- 站点定义包导入会把内容写入 `content/sites/<slug>/site-content.json`（产品行为）；
  E2E 用例使用 `e2e-bundle-*` 前缀的 slug，该前缀已在 `.gitignore` 中忽略。

## 10. CI

GitHub Actions（`.github/workflows/ci.yml`）在 push/PR 上运行：JS（lint/typecheck/test/build + 契约 codegen 校验 + 各 verify）、
Go（test/vet/build/coverage）、Migration smoke（migrate→seed→backup→boot+health check）、JS coverage 基线。详见 [`../README.md`](../README.md) §CI。
