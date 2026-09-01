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

## 校验方式（双侧强制）

- TS：`packages/shared/src/contract.test.ts` 读取 `contracts/*.json`，断言实现与
  golden 向量 / 枚举规范集合一致（`pnpm test` 覆盖）。
- Go：`apps/download-gateway/internal/contract/contract_test.go` 读取同一份 JSON
  逐值断言常量与 HMAC 输出一致（`go test ./...` 覆盖）。

任一侧改动导致偏离契约，对应测试会立即失败。

## 修改流程

1. 先改 TS 权威实现（`packages/shared/src/*.ts`）。
2. 同步更新 `contracts/*.json` 的 golden 向量 / 枚举集合。
3. 同步 Go 常量（`internal/contract/contract.go`）或校验逻辑。
4. 跑 `pnpm test` 与 `go test ./...`，双侧全绿后再提交（同一提交内包含 JSON 与两侧实现）。

## 约定

- `schema_version` 当前为 1；若字段结构变更需升级并同步两侧解析逻辑。
- golden 向量使用**固定测试密钥/令牌**，仅用于跨语言对拍，禁止放入真实生产密钥。
- 枚举值以 `enums.json` 为准；新增状态必须先加进 JSON，再由两侧实现引用。
