package gateway

import (
	"context"
	"database/sql"
	"log/slog"
	"time"
)

// SelfReporter 同机直写心跳 + 指标到控制库。
//
// 与 HTTP 上报(MetricsReporter)不同,SelfReporter 直接写 gateway_nodes /
// gateway_metrics 表,复用 controlDB(ticketDB) 读写连接,消除对 METRICS_REPORT_URL
// 配置的依赖,保证「同机部署的 gateway」稳定出现在 admin 节点列表。
//
// 时间戳统一使用 Unix 秒,与 TS 侧 drizzle `mode:'timestamp'` 及 HTTP 上报路径
// (admin 用 JS Date 经 drizzle 转秒)语义一致。
type SelfReporter struct {
	ready     func() bool
	nodeID    string
	endpoint  string
	db        *sql.DB
	metrics   *metrics
	cacheRoot string
	proc      *procSampler
}

// NewSelfReporter 创建同机直写上报器。db 为控制库读写连接(ticketDB),nil 时直写禁用。
// proc 为运行时资源占用采样器,可为 nil(此时 cpu_percent / memory_bytes 写 NULL)。
func NewSelfReporter(
	nodeID string,
	endpoint string,
	db *sql.DB,
	m *metrics,
	cacheRoot string,
	proc *procSampler,
) *SelfReporter {
	return &SelfReporter{
		nodeID:    nodeID,
		endpoint:  endpoint,
		db:        db,
		metrics:   m,
		cacheRoot: cacheRoot,
		proc:      proc,
	}
}

// Report 执行一次心跳 upsert + 指标写入。失败仅记录日志,不影响下载主路径。
func (r *SelfReporter) Report(ctx context.Context) {
	if r.db == nil {
		return
	}

	hits := r.metrics.cacheHitTotal.Load()
	misses := r.metrics.cacheMissTotal.Load()
	total := hits + misses
	hitRatio := 0.0
	if total > 0 {
		hitRatio = float64(hits) / float64(total)
	}

	diskRatio, _, _ := diskUsage(r.cacheRoot)

	// 运行时占用:CPU 占用率需完成首次采样(窗口基准)后才有效;
	// 平台不支持 RSS 采样时写 NULL,而不是用 0 冒充「占用为 0」。
	ps := r.proc.snapshot()
	cpuPercent := sql.NullFloat64{}
	if ps.CPUPercent >= 0 {
		cpuPercent = sql.NullFloat64{Float64: ps.CPUPercent, Valid: true}
	}
	memoryBytes := sql.NullInt64{}
	if ps.RSSAvailable {
		memoryBytes = sql.NullInt64{Int64: int64(ps.RSSBytes), Valid: true}
	}

	now := time.Now().Unix()

	// 1) upsert 节点 + 心跳(node_id 唯一冲突时只更新心跳与 endpoint)
	// 注意:gateway_nodes.created_at / updated_at 为 NOT NULL 且无 DB 层 DEFAULT
	// (drizzle $defaultFn 是应用层填值),Go 直写必须显式提供,否则 NOT NULL 约束失败。
	if _, err := r.db.ExecContext(ctx, `
INSERT INTO gateway_nodes (node_id, name, endpoint, region, last_heartbeat_at, created_at, updated_at)
VALUES (?, ?, COALESCE(NULLIF(?, ''), 'auto-registered'), 'default', ?, ?, ?)
ON CONFLICT(node_id) DO UPDATE SET
  last_heartbeat_at = excluded.last_heartbeat_at,
  updated_at = excluded.updated_at,
  endpoint = CASE WHEN excluded.endpoint = 'auto-registered' THEN gateway_nodes.endpoint ELSE excluded.endpoint END`,
		r.nodeID, r.nodeID, r.endpoint, now, now, now,
	); err != nil {
		r.metrics.selfReportUpsertErrors.Add(1)
		slog.Warn("self_report_upsert_error", "error", err.Error())
		return
	}

	// 2) 写入指标(带宽使用率由 Router API 计算,同机直写置 NULL)
	if _, err := r.db.ExecContext(ctx, `
INSERT INTO gateway_metrics (node_id, bytes_sent, bytes_origin, active_connections, cache_hit_ratio, bandwidth_usage, disk_usage, cpu_percent, memory_bytes, healthy, reported_at)
VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
		r.nodeID,
		r.metrics.clientBytes.Load(),
		r.metrics.originBytes.Load(),
		r.metrics.activeDownloads.Load(),
		hitRatio,
		diskRatio,
		cpuPercent,
		memoryBytes,
		r.ready == nil || r.ready(),
		now,
	); err != nil {
		r.metrics.selfReportMetricsErrors.Add(1)
		slog.Warn("self_report_metrics_error", "error", err.Error())
	}
}

// Run 启动周期直写,每 30s 一次。ctx 取消时退出。
func (r *SelfReporter) Run(ctx context.Context) {
	if r.db == nil {
		slog.Warn("self_report_disabled", "reason", "no writable control DB connection")
		return
	}
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()

	slog.Info("self_report_started", "node_id", r.nodeID, "interval", "30s")

	// 首次立即直写
	r.Report(ctx)

	for {
		select {
		case <-ctx.Done():
			slog.Info("self_report_stopped")
			return
		case <-ticker.C:
			r.Report(ctx)
		}
	}
}
