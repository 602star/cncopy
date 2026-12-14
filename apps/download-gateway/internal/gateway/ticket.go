package gateway

import (
	"context"
	"encoding/hex"
	"errors"
	"net/http"
	"time"

	"github.com/cncopy/download-gateway/internal/contract"
)

// hashTicketToken 是 contract.HashTicketToken 的包内别名（见 internal/contract）。
// 与 packages/shared/src/ticket.ts 的 hashTicketToken 逐字节一致，用于按 token_hash 查库。
func hashTicketToken(secret, token string) string {
	return contract.HashTicketToken(secret, token)
}

// 只有显式信任的直接代理可传入编号。客户端自行重试、不同票据和分段仍分别计费。
func (s *server) proxyChargeKey(r *http.Request, token string) string {
	id := r.Header.Get("X-Cncopy-Download-Id")
	if r.Method != http.MethodGet || len(id) != 32 {
		return ""
	}
	if _, err := hex.DecodeString(id); err != nil {
		return ""
	}
	peer, ok := normalizeIPString(r.RemoteAddr)
	if !ok {
		return ""
	}
	for _, prefix := range s.cfg.RetryProxies {
		if prefix.Contains(peer.Unmap()) {
			return hashTicketToken(s.cfg.TicketSigningSecret, token+"\x00"+id+"\x00"+requestHost(r)+"\x00"+r.Header.Get("Range"))
		}
	}
	return ""
}

const chargeSQL = `UPDATE download_tickets SET
 max_requests = max_requests - 1,
 consumed_at = CASE WHEN max_requests = 1 THEN unixepoch() ELSE consumed_at END
 WHERE id = ? AND status = 'ACTIVE' AND expires_at > unixepoch()
 AND consumed_at IS NULL AND max_requests > 0`

func (s *server) consumeRequest(ctx context.Context, t *Ticket, key string) error {
	if s.ticketDB == nil {
		return errors.New("ticket database unavailable")
	}
	if key == "" {
		res, err := s.ticketDB.ExecContext(ctx, chargeSQL, t.ID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n != 1 {
			return errTicketExhausted
		}
		return nil
	}
	// 首条语句即获取 SQLite 写锁，去重记录和扣次在同一事务提交。
	tx, err := s.ticketDB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO download_request_charges(request_hash,ticket_id,expires_at)
 VALUES(?,?,unixepoch()+60) ON CONFLICT(request_hash) DO UPDATE SET expires_at=excluded.expires_at
 WHERE download_request_charges.expires_at<=unixepoch()`, key, t.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		// 已扣最后一次也允许重试，但不允许已撤销或过期的票据。
		var valid bool
		err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM download_request_charges c
 JOIN download_tickets t ON t.id=c.ticket_id
 WHERE c.request_hash=? AND t.id=? AND c.expires_at>unixepoch()
 AND t.status='ACTIVE' AND t.expires_at>unixepoch())`, key, t.ID).Scan(&valid)
		if err != nil {
			return err
		}
		if !valid {
			return errTicketExhausted
		}
		return nil
	}
	res, err = tx.ExecContext(ctx, chargeSQL, t.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return errTicketExhausted
	}
	return tx.Commit()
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
	if t.Status != contract.TicketStatusActive {
		return errTicketInactive
	}
	if !t.ExpiresAt.After(now) {
		return errTicketExpired
	}
	if t.ConsumedAt != nil {
		return errTicketConsumed
	}
	if t.MaxRequests <= 0 {
		return errTicketExhausted
	}
	return nil
}
