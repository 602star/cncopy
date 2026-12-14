package gateway

import (
	"context"
	"database/sql"
	"net/http"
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
	go a.loop(s.controlDB)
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
		ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
		defer cancel()
		_, _ = db.ExecContext(ctx, `INSERT INTO download_attempts
    (id,ticket_id,state,is_range,bytes_sent,outcome,started_at,updated_at,charge_hash,refunded) VALUES (?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET state=excluded.state, bytes_sent=excluded.bytes_sent,
      outcome=excluded.outcome, updated_at=excluded.updated_at,refunded=excluded.refunded WHERE download_attempts.refunded=0`, a.id, a.ticketID, state, a.isRange, bytes, outcome, a.started, time.Now().Unix(), a.charge, refunded)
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
