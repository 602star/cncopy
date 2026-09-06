package gateway

import (
	"fmt"
	"io"
	"net/http"
	"sync/atomic"
)

// metrics 网关业务指标(§22.12 / §15.2)。全部用原子计数,可并发读写。
type metrics struct {
	activeDownloads         atomic.Int64
	activeOriginFetches     atomic.Int64
	cacheHitTotal           atomic.Int64
	cacheMissTotal          atomic.Int64
	cacheHitBytes           atomic.Int64
	originBytes             atomic.Int64
	clientBytes             atomic.Int64
	upstreamErrors          atomic.Int64
	digestErrors            atomic.Int64
	partialCount            atomic.Int64
	singleflightWaiters     atomic.Int64
	downloadThrottledTotal  atomic.Int64
	localHitsTotal          atomic.Int64
	localBytes              atomic.Int64
	eventQueueDepth         atomic.Int64
	eventDroppedTotal       atomic.Int64
	eventFlushErrorsTotal   atomic.Int64
	hitFlushErrorsTotal     atomic.Int64
	hitDroppedTotal         atomic.Int64
	selfReportUpsertErrors  atomic.Int64
	selfReportMetricsErrors atomic.Int64
}

// countingWriter 统计写入字节数的 ResponseWriter 包装。
type countingWriter struct {
	http.ResponseWriter
	n int64
}

func (c *countingWriter) Write(b []byte) (int, error) {
	n, err := c.ResponseWriter.Write(b)
	c.n += int64(n)
	return n, err
}

// writePrometheus 输出 Prometheus 文本格式指标。cacheDiskRatio 为磁盘使用比例(0-1,-1 表示未知)。
func (m *metrics) writePrometheus(w io.Writer, cacheDiskRatio float64) {
	writeMetric := func(name, typ, help string, v any) {
		fmt.Fprintf(w, "# HELP %s %s\n# TYPE %s %s\n%s %v\n", name, help, name, typ, name, v)
	}

	writeMetric("active_downloads", "gauge", "Current in-flight download requests.", m.activeDownloads.Load())
	writeMetric("active_origin_fetches", "gauge", "Current in-flight origin fetches.", m.activeOriginFetches.Load())
	writeMetric("cache_hit_total", "counter", "Total cache hits.", m.cacheHitTotal.Load())
	writeMetric("cache_miss_total", "counter", "Total cache misses.", m.cacheMissTotal.Load())
	writeMetric("cache_hit_bytes", "counter", "Total bytes served from cache.", m.cacheHitBytes.Load())
	writeMetric("origin_bytes", "counter", "Total bytes fetched from origin.", m.originBytes.Load())
	writeMetric("client_bytes", "counter", "Total bytes sent to clients.", m.clientBytes.Load())
	writeMetric("upstream_errors", "counter", "Total upstream fetch errors.", m.upstreamErrors.Load())
	writeMetric("digest_errors", "counter", "Total digest/size verification failures.", m.digestErrors.Load())
	writeMetric("partial_count", "gauge", "Current partial files count.", m.partialCount.Load())
	writeMetric("cache_disk_ratio", "gauge", "Cache root filesystem usage ratio (0-1).", cacheDiskRatio)
	writeMetric("singleflight_waiters", "gauge", "Current singleflight waiters.", m.singleflightWaiters.Load())
	writeMetric("download_throttled_total", "counter", "Total download requests throttled.", m.downloadThrottledTotal.Load())
	writeMetric("local_hits_total", "counter", "Total downloads served from local uploaded files.", m.localHitsTotal.Load())
	writeMetric("local_bytes", "counter", "Total bytes served from local uploaded files.", m.localBytes.Load())
	writeMetric("event_writer_queue_depth", "gauge", "Current queued download events awaiting flush.", m.eventQueueDepth.Load())
	writeMetric("event_writer_dropped_total", "counter", "Total download events dropped due to full queue.", m.eventDroppedTotal.Load())
	writeMetric("event_writer_flush_errors_total", "counter", "Total event batch flush failures.", m.eventFlushErrorsTotal.Load())
	writeMetric("hit_flush_errors_total", "counter", "Total hit stat flush failures.", m.hitFlushErrorsTotal.Load())
	writeMetric("hit_tracker_dropped_total", "counter", "Total hit stats dropped due to accumulator key cap.", m.hitDroppedTotal.Load())
	writeMetric("self_report_upsert_errors_total", "counter", "Total same-host self-report node heartbeat upsert failures.", m.selfReportUpsertErrors.Load())
	writeMetric("self_report_metrics_errors_total", "counter", "Total same-host self-report metric insert failures.", m.selfReportMetricsErrors.Load())
}
