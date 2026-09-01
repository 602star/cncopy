package gateway

import (
	"fmt"
	"time"
)

// cachePolicy 缓存策略(依据 AI_DEVELOPMENT_SPEC.md §7.4 / 附录 A.2)。
// V1 使用内置默认策略;CACHE_POLICY_CONFIG 的自定义解析在 step-8 接入。
type cachePolicy struct {
	MaxObjectSize          int64
	PartialMaxAge          time.Duration
	LowWatermark           int
	HighWatermark          int
	EmergencyWatermark     int
	SingleflightWaitTimeout time.Duration
	RangeOnMiss            string
	Rules                  []ttlRule
}

type ttlRule struct {
	MaxSize              int64 // 0 = unlimited
	TTL                  time.Duration
	ContinueOnDisconnect string // "true" | "false" | "progress>=70%"
}

func defaultCachePolicy() *cachePolicy {
	return &cachePolicy{
		MaxObjectSize:           5 * 1024 * 1024 * 1024, // 5GB
		PartialMaxAge:           2 * time.Hour,
		LowWatermark:            70,
		HighWatermark:           80,
		EmergencyWatermark:      90,
		SingleflightWaitTimeout: 60 * time.Second,
		RangeOnMiss:             "passthrough_no_cache",
		Rules: []ttlRule{
			{MaxSize: 10 << 20, TTL: 7 * 24 * time.Hour, ContinueOnDisconnect: "true"},
			{MaxSize: 50 << 20, TTL: 3 * 24 * time.Hour, ContinueOnDisconnect: "progress>=70%"},
			{MaxSize: 200 << 20, TTL: 24 * time.Hour, ContinueOnDisconnect: "false"},
			{MaxSize: 0, TTL: 3 * time.Hour, ContinueOnDisconnect: "false"},
		},
	}
}

// ttlForSize 按 §7.4 大小分档返回基础 TTL。
func (p *cachePolicy) ttlForSize(size int64) time.Duration {
	for _, r := range p.Rules {
		if r.MaxSize == 0 || size <= r.MaxSize {
			return r.TTL
		}
	}
	return p.Rules[len(p.Rules)-1].TTL
}

// continueOnDisconnect 返回指定大小档位的断线策略(§7.8)。
func (p *cachePolicy) continueOnDisconnect(size int64) string {
	for _, r := range p.Rules {
		if r.MaxSize == 0 || size <= r.MaxSize {
			return r.ContinueOnDisconnect
		}
	}
	return p.Rules[len(p.Rules)-1].ContinueOnDisconnect
}

// shouldContinueOnDisconnect 依据断线策略决定客户端断开后是否继续回源(§7.8)。
// policy 取值:"true" / "false" / "progress>=NN%"(NN 为 0-100 的整数)。
func shouldContinueOnDisconnect(policy string, size, downloaded int64) bool {
	switch policy {
	case "true":
		return true
	case "false":
		return false
	default:
		var pct float64
		if n, err := fmt.Sscanf(policy, "progress>=%f%%", &pct); n == 1 && err == nil {
			if size <= 0 {
				return false
			}
			return float64(downloaded)/float64(size) >= pct/100
		}
		return false
	}
}
