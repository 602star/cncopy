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
 WHERE id = ? AND token_hash = ? AND status = 'ACTIVE' AND expires_at > unixepoch()
 AND consumed_at IS NULL AND max_requests > 0`

func (s *server) consumeRequest(ctx context.Context, t *Ticket, key string) error {
	if s.ticketDB == nil {
		return errors.New("ticket database unavailable")
	}
	if key == "" {
		return errors.New("missing request charge key")
	}
	// 首条语句即获取 SQLite 写锁，去重记录和扣次在同一事务提交。
	tx, err := s.ticketDB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `INSERT INTO download_request_charges(request_hash,ticket_id,expires_at,pending)
 VALUES(?,?,unixepoch()+45,1) ON CONFLICT(request_hash) DO UPDATE SET expires_at=excluded.expires_at,pending=1
 WHERE download_request_charges.expires_at<=unixepoch() AND download_request_charges.pending=0`, key, t.ID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		// 已扣最后一次也允许重试，但不允许已撤销或过期的票据。
		var valid bool
		err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM download_request_charges c
 JOIN download_tickets t ON t.id=c.ticket_id
 WHERE c.request_hash=? AND t.id=? AND t.token_hash=? AND c.expires_at>unixepoch()
 AND t.status='ACTIVE' AND t.expires_at>unixepoch())`, key, t.ID, t.TokenHash).Scan(&valid)
		if err != nil {
			return err
		}
		if !valid {
			return errTicketExhausted
		}
		// 多个代理尝试共享一次预占。任何一次成功后，其余尝试均不得退款。
		if _, err = tx.ExecContext(ctx, `UPDATE download_request_charges SET pending=pending+1,expires_at=unixepoch()+45 WHERE request_hash=? AND pending>0`, key); err != nil {
			return err
		}
		return tx.Commit()
	}
	res, err = tx.ExecContext(ctx, chargeSQL, t.ID, t.TokenHash)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return errTicketExhausted
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.metrics.quotaReserved.Add(1)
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

// 在独立超时内结算，客户端关闭连接不会取消返还。已确认或已退款的记录不会再次改变额度。
func (s *server) settleRequest(ticketID int64, key string, confirm bool) (bool, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	if confirm {
		res, err := s.ticketDB.ExecContext(ctx, `UPDATE download_request_charges SET pending=0, expires_at=unixepoch()+60
 WHERE request_hash=? AND ticket_id=? AND pending>0`, key, ticketID)
		if err == nil {
			if n, _ := res.RowsAffected(); n == 1 {
				s.metrics.quotaConfirmed.Add(1)
			}
		}
		return false, err
	}
	tx, err := s.ticketDB.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `DELETE FROM download_request_charges WHERE request_hash=? AND ticket_id=? AND pending=1`, key, ticketID)
	if err != nil {
		return false, err
	}
	refunded := false
	if n, _ := res.RowsAffected(); n == 1 {
		res, err = tx.ExecContext(ctx, `UPDATE download_tickets SET max_requests=max_requests+1,consumed_at=NULL
 WHERE id=? AND status='ACTIVE' AND expires_at>unixepoch()`, ticketID)
		if err == nil {
			n, _ = res.RowsAffected()
			refunded = n == 1
		}
	} else {
		_, err = tx.ExecContext(ctx, `UPDATE download_request_charges SET pending=pending-1 WHERE request_hash=? AND ticket_id=? AND pending>1`, key, ticketID)
	}
	if err != nil {
		return false, err
	}
	if err = tx.Commit(); err != nil {
		return false, err
	}
	if refunded {
		s.metrics.quotaRefunded.Add(1)
	}
	return refunded, nil
}

// 长下载定期续期。网关异常退出后，维护任务可释放无人结算的预占额度。
func (s *server) renewCharge(ticketID int64, key string) func() {
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		ticker := time.NewTicker(10 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				res, err := s.ticketDB.ExecContext(ctx, `UPDATE download_request_charges SET expires_at=unixepoch()+45 WHERE request_hash=? AND ticket_id=? AND pending>0`, key, ticketID)
				if err != nil {
					if ctx.Err() == nil {
						s.metrics.settlementErrors.Add(1)
					}
					continue
				}
				if n, _ := res.RowsAffected(); n == 0 {
					return
				}
			}
		}
	}()
	return cancel
}
