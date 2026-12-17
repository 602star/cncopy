package gateway

import (
	"context"
	"database/sql"
	"log/slog"
	"net/http"
	"strings"
	"sync/atomic"
	"time"
)

// 独立于下载写路径，状态写库超时/失败不会中断文件传输。
// 定期心跳用于区分长下载与进程重启；不按数据块写 SQLite。
type downloadAttempt struct {
	id       string
	charge   string
	ticketID int64
	isRange  bool
	started  int64
	header   atomic.Int64
	final    chan attemptFinal
	done     chan struct{}
}
type attemptFinal struct {
	bytes    int64
	outcome  string
	refunded bool
}

func (s *server) beginAttempt(r *http.Request, ticketID int64, charge string) *downloadAttempt {
	if s.controlDB == nil || r.Method != http.MethodGet {
		return nil
	}
	a := &downloadAttempt{id: newRequestID(), charge: charge, ticketID: ticketID, isRange: r.Header.Get("Range") != "", started: time.Now().Unix(), final: make(chan attemptFinal, 1), done: make(chan struct{})}
	s.attempts.Go(func() { a.loop(s.controlDB) })
	return a
}
func (a *downloadAttempt) setHeader(status int) {
	if a != nil {
		a.header.Store(int64(status))
	}
}
func (a *downloadAttempt) finish(bytes int64, outcome string, refunded bool) {
	if a != nil {
		a.final <- attemptFinal{bytes, outcome, refunded}
	}
}
func (a *downloadAttempt) loop(db *sql.DB) {
	defer close(a.done)
	write := func(state, outcome string, bytes int64, refunded bool) {
		// 进度心跳可以跳过。结束状态只有一次，须覆盖控制库的写锁等待时间。
		terminal := state == "ended" || state == "failed"
		timeout := 250 * time.Millisecond
		if terminal {
			timeout = 6 * time.Second
		}
		ctx, cancel := context.WithTimeout(context.Background(), timeout)
		defer cancel()
		_, err := db.ExecContext(ctx, `INSERT INTO download_attempts
    (id,ticket_id,state,is_range,bytes_sent,outcome,started_at,updated_at,charge_hash,refunded) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET state=excluded.state, bytes_sent=excluded.bytes_sent,
      outcome=excluded.outcome, updated_at=excluded.updated_at,refunded=excluded.refunded WHERE download_attempts.refunded=0`, a.id, a.ticketID, state, a.isRange, bytes, outcome, a.started, time.Now().Unix(), a.charge, refunded)
		if err != nil && terminal {
			slog.Warn("download_attempt_finish_failed", "ticket_id", a.ticketID, "error", err)
		}
		// 代理切换网关后，同一预占的旧进程可能来不及结束记录。只关闭旧尝试，不再退款。
		if err == nil && state == "ended" && a.charge != "" && !strings.HasPrefix(a.charge, "direct:") {
			_, _ = db.ExecContext(ctx, `UPDATE download_attempts SET state='failed',outcome='GATEWAY_INTERRUPTED',updated_at=unixepoch()
                WHERE ticket_id=? AND charge_hash=? AND id<>? AND state IN ('preparing','transferring')`, a.ticketID, a.charge, a.id)
		}
	}
	write("preparing", "", 0, false)
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case final := <-a.final:
			state := "ended"
			if final.outcome != "success" {
				state = "failed"
			}
			write(state, final.outcome, final.bytes, final.refunded)
			return
		case <-ticker.C:
			state := "preparing"
			if code := a.header.Load(); code >= 200 && code < 300 {
				state = "transferring"
			}
			write(state, "", 0, false)
		}
	}
}

func (s *server) rejectedAttempt(r *http.Request, outcome string) {
	if s.controlDB == nil || r.Method != http.MethodGet {
		return
	}
	token := r.PathValue("ticket")
	if token == "" || len(token) > maxTicketLength {
		return
	}
	rd, err := s.resolveDownload(r.Context(), requestHost(r), token, false)
	if err != nil {
		return
	}
	s.beginAttempt(r, rd.ticket.ID, "").finish(0, outcome, false)
}
