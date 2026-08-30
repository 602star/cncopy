package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"
)

// hashTicketToken 与 packages/shared/src/ticket.ts 的 hashTicketToken 逐字节一致:
// HMAC-SHA256(secret, token) → 小写 hex。用于按 token_hash 查库。
func hashTicketToken(secret, token string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(token))
	return hex.EncodeToString(mac.Sum(nil))
}

// consumeRequest 对 ticket 做一次原子请求额度扣减(§8.4):
// max_requests 递减;扣到 0 时同时标记 consumed_at,使后续 validateTicket 拒绝。
// 使用「条件 UPDATE + RowsAffected 判断」避免 SELECT→判断→UPDATE 竞态。
// s.ticketDB 为 nil(测试/最小 server)时降级为放行(不引入实测写库依赖)。
func (s *server) consumeRequest(ctx context.Context, t *Ticket) error {
	if s.ticketDB == nil {
		return nil
	}
	q := `UPDATE download_tickets SET
	  max_requests = max_requests - 1,
	  consumed_at = CASE WHEN max_requests <= 1 THEN strftime('%s','now') ELSE consumed_at END
	WHERE id = ? AND max_requests > 0`
	res, err := s.ticketDB.ExecContext(ctx, q, t.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return errTicketExhausted
	}
	return nil
}

var (
	errTicketExpired   = errors.New("ticket expired")
	errTicketInactive  = errors.New("ticket inactive")
	errTicketConsumed  = errors.New("ticket consumed")
	errTicketExhausted = errors.New("ticket exhausted")
)

// validateTicket 校验 ticket 的时间/状态/消费语义(纯函数,便于单测)。
// host 作用域与 asset 归属校验需要站点/资产上下文,由调用方完成。
func validateTicket(t *Ticket, now time.Time) error {
	if t.Status != "ACTIVE" {
		return errTicketInactive
	}
	if t.ConsumedAt != nil {
		return errTicketConsumed
	}
	if !t.ExpiresAt.After(now) {
		return errTicketExpired
	}
	if t.MaxRequests <= 0 {
		return errTicketExhausted
	}
	return nil
}
