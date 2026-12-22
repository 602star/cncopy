package gateway

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"time"
)

// resultContextKey 在请求 context 中携带 *downloadResult,供 serve 路径回写 outcome。
type resultContextKey struct{}

func withResult(ctx context.Context, r *downloadResult) context.Context {
	return context.WithValue(ctx, resultContextKey{}, r)
}

func resultFrom(ctx context.Context) *downloadResult {
	if r, ok := ctx.Value(resultContextKey{}).(*downloadResult); ok {
		return r
	}
	return nil
}

// setOutcome 安全回写 outcome(无结果指针时静默忽略)。
func setOutcome(ctx context.Context, outcome string) {
	if r := resultFrom(ctx); r != nil {
		r.outcome = outcome
	}
}

// addOriginBytes 安全累加本请求的回源字节数(独立于全局原子计数器,避免并发串扰)。
func addOriginBytes(ctx context.Context, n int64) {
	if n <= 0 {
		return
	}
	if r := resultFrom(ctx); r != nil {
		r.originBytes += n
	}
}

// addCacheBytes 安全累加本请求的缓存命中字节数(独立于全局原子计数器,避免并发串扰)。
func addCacheBytes(ctx context.Context, n int64) {
	if n <= 0 {
		return
	}
	if r := resultFrom(ctx); r != nil {
		r.cacheBytes += n
	}
}

// downloadResult 一次下载请求的统计信息(§22.12 / §15.2 / M9 Direct bytes)。
type downloadResult struct {
	generation     int64
	eventID        string
	finishedAt     int64
	siteID         int64
	assetID        int64
	ticketID       int64
	codeID         int64
	cacheMode      string // HIT / MISS / BYPASS
	channel        string // 固定 "direct"
	bytesSent      int64
	originBytes    int64
	cacheBytes     int64
	outcome        string // success / CLIENT_ABORT / UPSTREAM_ERROR / DIGEST_FAIL / WAITER_TIMEOUT / INTERNAL
	requests       int64
	ranges         int64
	ipHash         string
	userAgentClass string // desktop / mobile / bot / other
	country        string // ISO 3166-1 alpha-2,可能为空(GeoIP 未配置时)
	city           string // 城市名(优先中文,兜底英文),可能为空
	asnOrg         string // 自治域组织名(运营商),可能为空
	startedAt      time.Time
}

// hashIP 对客户端 IP 做 SHA256,与 admin 的 ip_hash 约定一致(不落明文 IP)。
func hashIP(ip string) string {
	if ip == "" {
		ip = "unknown"
	}
	sum := sha256.Sum256([]byte(ip))
	return hex.EncodeToString(sum[:])
}

// recordDownload 上报一次下载事件(best-effort,事件写库为 nil 时直接跳过)。
func (s *server) recordDownload(r downloadResult) {
	writer := s.events.Load()
	if writer == nil || r.generation < 0 {
		s.metrics.eventDroppedTotal.Add(1)
		return
	}
	writer.write(r)
}

var errRestored = errors.New("queue belongs to previous database")

// writeBatch 在单事务内批量写 download_sessions + download_events(两表原子)。
func (e *eventWriter) writeBatch(batch []downloadResult) error {
	if len(batch) == 0 {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	tx, err := e.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// Reserve the destination before checking generation, including during online restore.
	if _, err := tx.ExecContext(ctx, "UPDATE download_sessions SET id=id WHERE 0"); err != nil {
		return err
	}
	var generation int64
	if err := tx.QueryRowContext(ctx, "PRAGMA user_version").Scan(&generation); err != nil {
		return err
	}
	for _, row := range batch {
		if row.generation != generation {
			return errRestored
		}
	}

	sessionStmt, err := tx.PrepareContext(ctx, `INSERT INTO download_sessions
		(site_id, asset_id, ticket_id, code_id, cache_mode, started_at, completed_at,
		request_count, range_count, bytes_sent, origin_bytes, cache_hit_bytes, outcome, ip_hash,
		user_agent_class, country, city, asn_org, created_at,event_id)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,?) ON CONFLICT(event_id) DO NOTHING`)
	if err != nil {
		return err
	}
	defer sessionStmt.Close()

	eventStmt, err := tx.PrepareContext(ctx, `INSERT INTO download_events
		 (site_id, asset_id, channel, code_id, ticket_id, cache_status, bytes_sent, ip_hash, created_at,event_id)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?,?) ON CONFLICT(event_id) DO NOTHING`)
	if err != nil {
		return err
	}
	defer eventStmt.Close()

	for _, r := range batch {
		now := r.finishedAt
		startedAt := r.startedAt.Unix()
		if _, err := sessionStmt.ExecContext(ctx,
			r.siteID, r.assetID, nullInt(r.ticketID), nullInt(r.codeID), r.cacheMode, startedAt, now,
			r.requests, r.ranges, r.bytesSent, r.originBytes, r.cacheBytes, r.outcome, r.ipHash,
			nullString(r.userAgentClass), nullString(r.country), nullString(r.city), nullString(r.asnOrg), now, r.eventID,
		); err != nil {
			return err
		}
		if _, err := eventStmt.ExecContext(ctx,
			r.siteID, r.assetID, r.channel, nullInt(r.codeID), nullInt(r.ticketID), r.cacheMode, r.bytesSent, r.ipHash, now, r.eventID,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Close 停止消费循环,排空剩余事件后返回(调用方随后关闭底层连接)。
func (e *eventWriter) Close() {
	if e == nil {
		return
	}
	close(e.stop)
	<-e.done
	e.queue.Close()
}

// nullInt 将 0 值映射为 NULL(0 表示无关联 ticket/code)。
func nullInt(v int64) any {
	if v == 0 {
		return nil
	}
	return v
}

// nullString 将空串映射为 NULL(避免空字符串污染分组统计)。
func nullString(v string) any {
	if v == "" {
		return nil
	}
	return v
}
