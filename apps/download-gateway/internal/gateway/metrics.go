package gateway

import (
	"fmt"
	"io"
	"net/http"
	"sync/atomic"
	"time"
)

// metrics 网关业务指标(§22.12 / §15.2)。全部用原子计数,可并发读写。
type metrics struct {
	quotaReserved           atomic.Int64
	quotaConfirmed          atomic.Int64
	quotaRefunded           atomic.Int64
	settlementErrors        atomic.Int64
	originTimeouts          atomic.Int64
	cachePressure           atomic.Int64
	prewarmSuccess          atomic.Int64
	prewarmErrors           atomic.Int64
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
	eventDegraded           atomic.Int64
	eventQueueDepth         atomic.Int64
	eventDroppedTotal       atomic.Int64
	eventFlushErrorsTotal   atomic.Int64
	hitFlushErrorsTotal     atomic.Int64
	hitDroppedTotal         atomic.Int64
	selfReportUpsertErrors  atomic.Int64
	selfReportMetricsErrors atomic.Int64
}

// countingWriter 统计写入字节数的 ResponseWriter 包装。
// 实现 Unwrap 与 io.ReaderFrom,保留 net/http 对缓存 HIT 与本地文件下载的 sendfile(2) 零拷贝路径。
type countingWriter struct {
	http.ResponseWriter
	n        int64
	status   int
	err      error
	onHeader func(int)
}

func (c *countingWriter) Unwrap() http.ResponseWriter {
	return c.ResponseWriter
}

func (c *countingWriter) WriteHeader(status int) {
	if c.status != 0 {
		return
	}
	c.status = status
	if c.onHeader != nil {
		c.onHeader(status)
	}
	c.ResponseWriter.WriteHeader(status)
}

func (c *countingWriter) Write(b []byte) (int, error) {
	if c.status == 0 {
		c.WriteHeader(http.StatusOK)
	}
	n, err := c.ResponseWriter.Write(b)
	c.n += int64(n)
	if err != nil {
		c.err = err
	}
	return n, err
}

func (c *countingWriter) ReadFrom(src io.Reader) (int64, error) {
	if c.status == 0 {
		c.WriteHeader(http.StatusOK)
	}
	if rf, ok := c.ResponseWriter.(io.ReaderFrom); ok {
		n, err := rf.ReadFrom(src)
		c.n += n
		if err != nil {
			c.err = err
		}
		return n, err
	}
	return io.Copy(struct{ io.Writer }{c}, src)
}

// prometheusState 组装 /metrics 所需的运行时状态。
// 使用结构体而非长参数列表,后续新增字段无需改动调用方。
type prometheusState struct {
	cacheDiskRatio   float64   // 缓存盘使用比例(0-1,-1 表示未知)
	proc             procStats // 本进程资源占用(CPU / 内存 / goroutine)
	concurrencyLimit int       // 下载并发上限(-1 = 不限)
	concurrencyInUse int       // 当前已占用下载槽位
	cpuThrottled     bool      // CPU 自适应是否处于降级状态
}

// writePrometheus 输出 Prometheus 文本格式指标。
func (m *metrics) writePrometheus(w io.Writer, st prometheusState) {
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
	writeMetric("ticket_reserved_total", "counter", "New ticket quota reservations.", m.quotaReserved.Load())
	writeMetric("ticket_confirmed_total", "counter", "Confirmed ticket reservations.", m.quotaConfirmed.Load())
	writeMetric("ticket_refunded_total", "counter", "Ticket reservations refunded on failure.", m.quotaRefunded.Load())
	writeMetric("ticket_settlement_errors_total", "counter", "Ticket settlement write failures.", m.settlementErrors.Load())
	writeMetric("origin_idle_timeouts_total", "counter", "Stalled origin response reads.", m.originTimeouts.Load())
	writeMetric("cache_reservation_denied_total", "counter", "Cache reservations denied by the disk budget.", m.cachePressure.Load())
	writeMetric("partial_count", "gauge", "Current partial files count.", m.partialCount.Load())
	writeMetric("cache_disk_ratio", "gauge", "Cache root filesystem usage ratio (0-1).", st.cacheDiskRatio)
	writeMetric("singleflight_waiters", "gauge", "Current singleflight waiters.", m.singleflightWaiters.Load())
	writeMetric("download_throttled_total", "counter", "Total download requests throttled.", m.downloadThrottledTotal.Load())
	writeMetric("local_hits_total", "counter", "Total downloads served from local uploaded files.", m.localHitsTotal.Load())
	writeMetric("local_bytes", "counter", "Total bytes served from local uploaded files.", m.localBytes.Load())
	writeMetric("event_writer_degraded", "gauge", "Persistent event queue unavailable.", m.eventDegraded.Load())
	writeMetric("event_writer_queue_depth", "gauge", "Current queued download events awaiting flush.", m.eventQueueDepth.Load())
	writeMetric("event_writer_dropped_total", "counter", "Total download events dropped on queue overflow or enqueue failure.", m.eventDroppedTotal.Load())
	writeMetric("event_writer_flush_errors_total", "counter", "Total event batch flush failures.", m.eventFlushErrorsTotal.Load())
	writeMetric("hit_flush_errors_total", "counter", "Total hit stat flush failures.", m.hitFlushErrorsTotal.Load())
	writeMetric("hit_tracker_dropped_total", "counter", "Total hit stats dropped due to accumulator key cap.", m.hitDroppedTotal.Load())
	writeMetric("prewarm_success_total", "counter", "Total objects successfully prewarmed.", m.prewarmSuccess.Load())
	writeMetric("prewarm_errors_total", "counter", "Total failed prewarm attempts.", m.prewarmErrors.Load())
	writeMetric("self_report_upsert_errors_total", "counter", "Total same-host self-report node heartbeat upsert failures.", m.selfReportUpsertErrors.Load())
	writeMetric("self_report_metrics_errors_total", "counter", "Total same-host self-report metric insert failures.", m.selfReportMetricsErrors.Load())

	// ── 本进程运行时占用:这一节回答「这个进程用了多少 CPU / 内存」 ──
	// 命名与 Node 侧 prom-client 默认指标(process_cpu_seconds_total /
	// process_resident_memory_bytes 等)对齐,便于在 Grafana 中跨服务对照。
	writeMetric("process_cpu_percent", "gauge", "Process CPU usage percentage over the last sample window (0-100, -1 = unknown).", st.proc.CPUPercent)
	// counter 不能出现负值(反而会让 PromQL 的 rate/increase 异常),采样不可用时直接不输出该行。
	if st.proc.CPUSeconds >= 0 {
		writeMetric("process_cpu_seconds_total", "counter", "Total CPU time consumed by this process in seconds since start.", st.proc.CPUSeconds)
	}
	writeMetric("process_resident_memory_supported", "gauge", "1 when resident memory (RSS) sampling is supported on this platform.", boolAsFloat(st.proc.RSSAvailable))
	if st.proc.RSSAvailable {
		writeMetric("process_resident_memory_bytes", "gauge", "Resident memory (RSS / Windows working set) of this process in bytes.", st.proc.RSSBytes)
	}
	writeMetric("process_start_time_seconds", "gauge", "Start time of this process as Unix seconds.", float64(st.proc.StartTime.Unix()))
	writeMetric("process_uptime_seconds", "gauge", "Uptime of this process in seconds.", time.Since(st.proc.StartTime).Seconds())
	writeMetric("go_goroutines", "gauge", "Number of goroutines that currently exist.", st.proc.Goroutines)
	writeMetric("go_memstats_heap_alloc_bytes", "gauge", "Heap bytes allocated and still in use by the Go runtime.", st.proc.HeapAllocBytes)
	writeMetric("go_memstats_sys_bytes", "gauge", "Total bytes of memory obtained from the OS by the Go runtime.", st.proc.SysBytes)

	// ── 下载并发与 CPU 自适应状态(降级时便于与 CPU 曲线对照)──
	writeMetric("download_concurrency_limit", "gauge", "Current download concurrency limit (-1 = unlimited).", st.concurrencyLimit)
	writeMetric("download_concurrency_in_use", "gauge", "Current in-use download concurrency slots.", st.concurrencyInUse)
	writeMetric("cpu_throttled", "gauge", "1 when CPU adaptive throttling is engaged.", boolAsFloat(st.cpuThrottled))
}

// boolAsFloat 把布尔状态转成 Prometheus 惯例的 0/1。
func boolAsFloat(b bool) int {
	if b {
		return 1
	}
	return 0
}
