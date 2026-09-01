// Package contract 定义下载网关与 TS 侧（packages/shared）之间的跨语言契约：
// 字符串枚举常量与 Ticket / Redeem 的 HMAC。单一事实源为仓库根 contracts/*.json，
// 由 contract_test.go 强制校验，防止 TS/Go 任一侧漂移。
//
// TS 权威定义位于 packages/shared/src/enums.ts；本包常量必须与 contracts/enums.json
// 中的规范集合逐值一致（contract_test.go 会读取 JSON 断言）。
package contract

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
)

// TicketStatus 下载凭据状态（download_tickets.status）。
const (
	TicketStatusActive  = "ACTIVE"
	TicketStatusExpired = "EXPIRED"
	TicketStatusRevoked = "REVOKED"
)

// HostType 域名类型（site_hosts.host_type）。
const (
	HostTypePrimary  = "PRIMARY"
	HostTypeAlias    = "ALIAS"
	HostTypeDownload = "DOWNLOAD"
)

// DistributionType 下载渠道类型（asset_distributions.type）。
const (
	DistributionTypeGithub = "GITHUB"
	DistributionTypePan    = "PAN"
	DistributionTypeDirect = "DIRECT"
	DistributionTypeUpload = "UPLOAD"
)

// ReleaseStatus 发布状态（releases.status）。
const (
	ReleaseStatusActive           = "ACTIVE"
	ReleaseStatusPrerelease       = "PRERELEASE"
	ReleaseStatusDraft            = "DRAFT"
	ReleaseStatusSuspectedRemoved = "SUSPECTED_REMOVED"
	ReleaseStatusRemoved          = "REMOVED"
	ReleaseStatusArchived         = "ARCHIVED"
)

// CacheStatus 下载缓存对象状态（业务语义；TS 权威定义于 enums.ts）。
// 注意：download_sessions.cache_mode / download_events.cache_status 的
// HIT/MISS/BYPASS 是 HTTP 缓存命中模式，与本枚举不同，勿混用。
const (
	CacheStatusMiss     = "MISS"
	CacheStatusFetching = "FETCHING"
	CacheStatusPartial  = "PARTIAL"
	CacheStatusReady    = "READY"
	CacheStatusExpired  = "EXPIRED"
	CacheStatusInvalid  = "INVALID"
)

// SiteStatus 站点状态（sites.status）。
const (
	SiteStatusDraft    = "DRAFT"
	SiteStatusActive   = "ACTIVE"
	SiteStatusDisabled = "DISABLED"
)

// SyncStatus GitHub 同步状态（projects.sync_status）。值为小写，与其它枚举大写不同。
const (
	SyncStatusOk    = "ok"
	SyncStatusError = "error"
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
