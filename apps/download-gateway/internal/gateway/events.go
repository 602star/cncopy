package gateway

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"log/slog"
	"net"
	"net/http"
	"strings"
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

// downloadResult 一次下载请求的统计信息(§22.12 / §15.2 / M9 Direct bytes)。
type downloadResult struct {
	siteID      int64
	assetID     int64
	ticketID    int64
	codeID      int64
	cacheMode   string // HIT / MISS / BYPASS
	channel     string // 固定 "direct"
	bytesSent   int64
	originBytes int64
	cacheBytes  int64
	outcome     string // success / CLIENT_ABORT / UPSTREAM_ERROR / DIGEST_FAIL / WAITER_TIMEOUT / INTERNAL
	requests    int64
	ranges      int64
	ipHash      string
	userAgentClass string // desktop / mobile / bot / other
	country        string // ISO 3166-1 alpha-2,可能为空(GeoIP 未配置时)
	city           string // 城市名(优先中文,兜底英文),可能为空
	asnOrg         string // 自治域组织名(运营商),可能为空
	startedAt   time.Time
}

// eventWriter 异步 best-effort 写控制库的 download_sessions / download_events。
// 绝不阻塞下载主路径;有界 channel + 单消费者批量事务,队列满丢弃并计数。
type eventWriter struct {
	db         *sql.DB
	events     chan downloadResult
	stop       chan struct{}
	done       chan struct{}
	batchSize  int
	flushEvery time.Duration
	metrics    *metrics
}

func newEventWriter(db *sql.DB, queueSize, batchSize int, flushEvery time.Duration, m *metrics) *eventWriter {
	if db == nil {
		return nil
	}
	if m == nil {
		m = &metrics{}
	}
	if queueSize <= 0 {
		queueSize = defaultEventQueueSize
	}
	if batchSize <= 0 {
		batchSize = defaultEventBatchSize
	}
	if flushEvery <= 0 {
		flushEvery = defaultEventFlushInterval
	}
	ew := &eventWriter{
		db:         db,
		events:     make(chan downloadResult, queueSize),
		stop:       make(chan struct{}),
		done:       make(chan struct{}),
		batchSize:  batchSize,
		flushEvery: flushEvery,
		metrics:    m,
	}
	go ew.loop()
	return ew
}

// hashIP 对客户端 IP 做 SHA256,与 admin 的 ip_hash 约定一致(不落明文 IP)。
func hashIP(ip string) string {
	if ip == "" {
		ip = "unknown"
	}
	sum := sha256.Sum256([]byte(ip))
	return hex.EncodeToString(sum[:])
}

// clientIP 提取真实客户端 IP,与 web 侧(events.ts requestIp)口径对齐:
// 当对端是可信反向代理(回环/内网,如 nginx)时,优先读 X-Forwarded-For 首跳,
// 回退 X-Real-IP;否则退回 RemoteAddr,避免信任客户端可伪造的 XFF 头。
func clientIP(r *http.Request) string {
	if isTrustedProxy(r.RemoteAddr) {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			for _, part := range strings.Split(xff, ",") {
				if first := strings.TrimSpace(part); first != "" {
					return first
				}
			}
		}
		if xrip := strings.TrimSpace(r.Header.Get("X-Real-IP")); xrip != "" {
			return xrip
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// isTrustedProxy 判断 RemoteAddr 是否为可信反向代理(回环/内网地址)。
// 仅可信代理转发的 X-Forwarded-For / X-Real-IP 才可信,防客户端伪造。
func isTrustedProxy(remoteAddr string) bool {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		host = remoteAddr
	}
	ip := net.ParseIP(host)
	return ip != nil && (ip.IsLoopback() || ip.IsPrivate())
}

// recordDownload 上报一次下载事件(best-effort,事件写库为 nil 时直接跳过)。
func (s *server) recordDownload(r downloadResult) {
	if s.events == nil {
		return
	}
	s.events.write(r)
}

func (e *eventWriter) write(r downloadResult) {
	if e == nil {
		return
	}
	// 非阻塞入队;队列满则丢弃并计数,保证下载主路径零阻塞。
	select {
	case e.events <- r:
		e.metrics.eventQueueDepth.Add(1)
	default:
		e.metrics.eventDroppedTotal.Add(1)
		if e.metrics.eventDroppedTotal.Load()%1000 == 1 {
			slog.Warn("event_queue_full_dropped", "dropped_total", e.metrics.eventDroppedTotal.Load())
		}
	}
}

// loop 单消费者:攒满 batchSize 或距上批 flushEvery 即批量写库(单事务两表原子)。
func (e *eventWriter) loop() {
	defer close(e.done)
	batch := make([]downloadResult, 0, e.batchSize)
	timer := time.NewTimer(e.flushEvery)
	defer timer.Stop()

	flush := func() {
		if len(batch) == 0 {
			return
		}
		if err := e.writeBatch(batch); err != nil {
			e.metrics.eventFlushErrorsTotal.Add(1)
			slog.Warn("event_batch_flush_failed", "batch", len(batch), "error", err.Error())
		}
		batch = batch[:0]
	}

	resetTimer := func() {
		if !timer.Stop() {
			select {
			case <-timer.C:
			default:
			}
		}
		timer.Reset(e.flushEvery)
	}

	for {
		select {
		case r := <-e.events:
			e.metrics.eventQueueDepth.Add(-1)
			batch = append(batch, r)
			if len(batch) >= e.batchSize {
				flush()
				resetTimer()
			}
		case <-timer.C:
			flush()
			resetTimer()
		case <-e.stop:
			// 排空剩余缓冲后落库,再退出(此时 HTTP 已停止接受新请求,排空有界)。
			for {
				select {
				case r := <-e.events:
					e.metrics.eventQueueDepth.Add(-1)
					batch = append(batch, r)
				default:
					flush()
					return
				}
			}
		}
	}
}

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

	sessionStmt, err := tx.PrepareContext(ctx, `INSERT INTO download_sessions
		(site_id, asset_id, ticket_id, code_id, cache_mode, started_at, completed_at,
		request_count, range_count, bytes_sent, origin_bytes, cache_hit_bytes, outcome, ip_hash,
		user_agent_class, country, city, asn_org, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer sessionStmt.Close()

	eventStmt, err := tx.PrepareContext(ctx, `INSERT INTO download_events
		 (site_id, asset_id, channel, code_id, ticket_id, cache_status, bytes_sent, ip_hash, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer eventStmt.Close()

	now := time.Now().Unix()
	for _, r := range batch {
		startedAt := r.startedAt.Unix()
		if _, err := sessionStmt.ExecContext(ctx,
			r.siteID, r.assetID, nullInt(r.ticketID), nullInt(r.codeID), r.cacheMode, startedAt, now,
			r.requests, r.ranges, r.bytesSent, r.originBytes, r.cacheBytes, r.outcome, r.ipHash,
			nullString(r.userAgentClass), nullString(r.country), nullString(r.city), nullString(r.asnOrg), now,
		); err != nil {
			return err
		}
		if _, err := eventStmt.ExecContext(ctx,
			r.siteID, r.assetID, r.channel, nullInt(r.codeID), nullInt(r.ticketID), r.cacheMode, r.bytesSent, r.ipHash, now,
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
