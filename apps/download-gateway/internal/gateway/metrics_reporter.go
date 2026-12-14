package gateway

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"time"
)

// MetricsReporter 周期性向 Router API 上报网关指标（§M15 带宽感知路由）。
type MetricsReporter struct {
	ready      func() bool
	endpoint   string
	nodeID     string
	metricsURL string
	token      string
	metrics    *metrics
	httpClient *http.Client
	cacheRoot  string
	proc       *procSampler
}

// NewMetricsReporter 创建指标上报器。proc 为本进程资源采样器,可为 nil(上报值为 -1)。
func NewMetricsReporter(
	nodeID string,
	metricsURL string,
	m *metrics,
	httpClient *http.Client,
	cacheRoot string,
	proc *procSampler,
	token ...string,
) *MetricsReporter {
	tok := ""
	if len(token) > 0 {
		tok = token[0]
	}
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 10 * time.Second}
	}
	return &MetricsReporter{
		nodeID:     nodeID,
		metricsURL: metricsURL,
		token:      tok,
		metrics:    m,
		httpClient: httpClient,
		cacheRoot:  cacheRoot,
		proc:       proc,
	}
}

// ReportPayload 上报指标 JSON 结构。CPU/内存在不可用时上报 -1。
type ReportPayload struct {
	Healthy           bool    `json:"healthy"`
	Endpoint          string  `json:"endpoint,omitempty"`
	NodeID            string  `json:"node_id"`
	BytesSent         int64   `json:"bytes_sent"`
	BytesOrigin       int64   `json:"bytes_origin"`
	ActiveConnections int64   `json:"active_connections"`
	CacheHitRatio     float64 `json:"cache_hit_ratio"`
	BandwidthUsage    float64 `json:"bandwidth_usage"`
	DiskUsage         float64 `json:"disk_usage"`
	CPUPercent        float64 `json:"cpu_percent"`
	MemoryBytes       int64   `json:"memory_bytes"`
}

// Report 执行一次指标上报。失败仅记录日志，不影响下载主路径。
func (r *MetricsReporter) Report(ctx context.Context) {
	// 计算缓存命中率
	hits := r.metrics.cacheHitTotal.Load()
	misses := r.metrics.cacheMissTotal.Load()
	total := hits + misses
	hitRatio := 0.0
	if total > 0 {
		hitRatio = float64(hits) / float64(total)
	}

	// 磁盘使用比例
	diskRatio, _, _ := diskUsage(r.cacheRoot)

	// 运行时占用:采样未完成或平台/内存不可用时上报 -1,由接收端写 NULL。
	ps := r.proc.snapshot()
	cpuPercent := -1.0
	if ps.CPUPercent >= 0 {
		cpuPercent = ps.CPUPercent
	}
	memoryBytes := int64(-1)
	if ps.RSSAvailable {
		memoryBytes = int64(ps.RSSBytes)
	}

	payload := ReportPayload{
		Healthy:           r.ready == nil || r.ready(),
		Endpoint:          r.endpoint,
		NodeID:            r.nodeID,
		BytesSent:         r.metrics.clientBytes.Load(),
		BytesOrigin:       r.metrics.originBytes.Load(),
		ActiveConnections: r.metrics.activeDownloads.Load(),
		CacheHitRatio:     hitRatio,
		BandwidthUsage:    -1, // 带宽使用率由 Router API 计算（需 max_bandwidth_mbps）
		DiskUsage:         diskRatio,
		CPUPercent:        cpuPercent,
		MemoryBytes:       memoryBytes,
	}

	body, err := json.Marshal(payload)
	if err != nil {
		slog.Warn("metrics_report_marshal_error", "error", err.Error())
		return
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, r.metricsURL, bytes.NewReader(body))
	if err != nil {
		slog.Warn("metrics_report_request_error", "error", err.Error())
		return
	}
	req.Header.Set("Content-Type", "application/json")
	if r.token != "" {
		req.Header.Set("Authorization", "Bearer "+r.token)
	}

	resp, err := r.httpClient.Do(req)
	if err != nil {
		slog.Warn("metrics_report_send_error", "error", err.Error())
		return
	}
	defer func() {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64*1024))
		_ = resp.Body.Close()
	}()

	if resp.StatusCode != http.StatusOK {
		slog.Warn("metrics_report_bad_status", "status", resp.StatusCode)
	}
}

// Run 启动周期性上报，每 30s 执行一次。ctx 取消时退出。
func (r *MetricsReporter) Run(ctx context.Context) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()

	slog.Info("metrics_reporter_started", "node_id", r.nodeID, "interval", "30s")

	// 首次立即上报
	r.Report(ctx)

	for {
		select {
		case <-ctx.Done():
			slog.Info("metrics_reporter_stopped")
			return
		case <-ticker.C:
			r.Report(ctx)
		}
	}
}
