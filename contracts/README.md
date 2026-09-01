# 跨语言契约（contracts/）

> 目录作用：把 TS（签发/权威）与 Go（校验/消费）之间共享的**字符串枚举**、
> **HMAC 哈希算法**与**归一化规则**固化为机器可读 JSON，防止下载直链鉴权、
> 兑换码校验在两套语言实现间静默漂移。

## 单一事实源

| 文件 | 内容 | TS 权威实现 | Go 消费/校验 |
|---|---|---|---|
| `enums.json` | 共享字符串枚举规范集合 | `packages/shared/src/enums.ts` | `apps/download-gateway/internal/contract/contract.go`（常量） |
| `ticket.json` | Download Ticket：TTL / 最大请求数 / HMAC golden 向量 | `packages/shared/src/ticket.ts` | `contract.go` 的 `HashTicketToken` + `ticket.go` 校验逻辑 |
| `redeem.json` | 兑换码：HMAC golden 向量 + 归一化样例 | `packages/shared/src/redeem.ts` | `contract.go` 的 `HashCode`（仅对拍，网关不处理兑换） |

## 校验方式（codegen + 双侧对拍）

- 枚举常量：由 `scripts/codegen-contracts.mjs` 从 `enums.json` 生成
  `packages/shared/src/contracts.generated.ts` 与
  `apps/download-gateway/internal/contract/enums.generated.go`，不再手写。
- CI 门禁：`node scripts/codegen-contracts.mjs && git diff --exit-code` 保证生成物
  与 JSON 一致（改动 JSON 后必须重新生成）。
- HMAC / 归一化：TS（`contract.test.ts`）与 Go（`contract_test.go`）读取同一份
  `ticket.json` / `redeem.json` golden 向量逐值对拍，任一侧偏离立即失败。

## 修改流程

1. 改 `contracts/*.json`（新增/调整枚举值、golden 向量、归一化样例）。
2. 跑 `pnpm codegen:contracts` 重新生成 TS / Go 枚举常量。
3. 同步 HMAC / 归一化实现（若涉及算法变更）。
4. 跑 `pnpm test` 与 `go test ./...`，双侧全绿后提交（同一提交内包含 JSON、生成物与实现）。

## 约定

- `schema_version` 当前为 1；若字段结构变更需升级并同步两侧解析逻辑。
- golden 向量使用**固定测试密钥/令牌**，仅用于跨语言对拍，禁止放入真实生产密钥。
- 枚举值以 `enums.json` 为准；新增状态必须先加进 JSON，再由两侧实现引用。
