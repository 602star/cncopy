// Package contract 定义下载网关与 TS 侧（packages/shared）之间的跨语言契约：
// 字符串枚举常量与 Ticket / Redeem 的 HMAC。单一事实源为仓库根 contracts/*.json。
//
// 枚举常量由 scripts/codegen-contracts.mjs 生成到 enums.generated.go，
// 本文件仅保留 HMAC 算法实现（与 packages/shared 逐字节一致）。
package contract

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
)

// HashTicketToken 计算 Download Ticket 的 HMAC-SHA256(secret, token)，小写 hex 输出。
// 与 packages/shared/src/ticket.ts 的 hashTicketToken 逐字节一致。
func HashTicketToken(secret, token string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(token))
	return hex.EncodeToString(mac.Sum(nil))
}

// HashCode 计算兑换码的 HMAC-SHA256(pepper, normalizedCode)，小写 hex 输出。
// 与 packages/shared/src/redeem.ts 的 hashCode 逐字节一致。
// 网关本身不处理兑换，此函数用于契约对拍与完整性验证。
func HashCode(pepper, normalizedCode string) string {
	mac := hmac.New(sha256.New, []byte(pepper))
	mac.Write([]byte(normalizedCode))
	return hex.EncodeToString(mac.Sum(nil))
}
