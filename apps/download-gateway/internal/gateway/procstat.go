package gateway

import (
	"log/slog"
	"runtime"
	"sync"
	"time"
)

// procStats 一次进程运行时资源占用快照(CPU / 内存 / goroutine)。
//
// 这是纯观测数据:限流决策仍由 cpuMonitor 负责,因此采样失败不会影响下载主路径,
// 不可用的字段以 -1 / false 表达,由调用方(指标端点 / 同机直写)决定如何呈现。
type procStats struct {
	CPUPercent     float64   // 采样窗口内进程 CPU 占用率(0-100),-1=不可用/尚未完成首次采样
	CPUSeconds     float64   // 进程启动以来累计 CPU 时间(秒),-1=不可用
	RSSBytes       uint64    // 常驻内存(RSS / Windows 工作集)字节数
	RSSAvailable   bool      // RSS 是否可用(平台无采样实现时为 false)
	Goroutines     int       // 当前 goroutine 数
	HeapAllocBytes uint64    // Go 堆已分配字节数
	SysBytes       uint64    // Go 运行时向操作系统申请的总字节数
	StartTime      time.Time // 本进程启动时间
}

// platformProcSample 平台相关采样函数的原始返回值。
type platformProcSample struct {
	CPUSeconds float64 // 累计 CPU 秒数,-1=不可用
	CPUPercent float64 // 窗口内 CPU 占用率(0-100),-1=不可用/首次仅填充基准
	RSSBytes   uint64  // 常驻内存字节数
	RSSOK      bool    // RSSBytes 是否有效
}

// platformProcSampler 由各平台文件实现(procstat_windows.go / procstat_linux.go / procstat_other.go)。
type platformProcSampler interface {
	sampleProc() platformProcSample
}

// defaultProcSampleInterval CPU 占用率是增量指标,需要足够宽的采样窗口才稳定。
const defaultProcSampleInterval = 5 * time.Second

// procSampler 周期性采样本进程资源占用,供 /metrics 与同机直写(admin 节点列表)使用。
type procSampler struct {
	mu         sync.RWMutex
	cpuPct     float64
	cpuSecs    float64
	rssBytes   uint64
	rssOK      bool
	goroutines int
	heapAlloc  uint64
	sysBytes   uint64
	sampled    bool
	started    time.Time
	interval   time.Duration
	done       chan struct{}
	stopOnce   sync.Once

	platform platformProcSampler
}

// newProcSampler 创建使用平台实现的采样器。采样器可能从未 start(比如单次抓取场景),
// 此时 snapshot() 仍返回 Go 运行时指标。
func newProcSampler() *procSampler {
	return newProcSamplerWith(newPlatformProcSampler(), defaultProcSampleInterval)
}

// newProcSamplerWith 注入平台实现与采样间隔(测试用)。
func newProcSamplerWith(p platformProcSampler, interval time.Duration) *procSampler {
	if interval <= 0 {
		interval = defaultProcSampleInterval
	}
	return &procSampler{
		cpuPct:   -1,
		cpuSecs:  -1,
		started:  time.Now(),
		interval: interval,
		done:     make(chan struct{}),
		platform: p,
	}
}

// start 立即采样一次(填充基准),随后启动后台循环。
func (s *procSampler) start() {
	if s == nil {
		return
	}
	s.sample()
	st := s.snapshot()
	go s.loop()
	slog.Info("proc_sampler_started",
		"interval", s.interval.String(),
		"rss_supported", st.RSSAvailable,
	)
}

// stop 停止后台采样(幂等)。
func (s *procSampler) stop() {
	if s == nil {
		return
	}
	s.stopOnce.Do(func() { close(s.done) })
}

// loop 后台采样循环。
func (s *procSampler) loop() {
	ticker := time.NewTicker(s.interval)
	defer ticker.Stop()
	for {
		select {
		case <-s.done:
			slog.Info("proc_sampler_stopped")
			return
		case <-ticker.C:
			s.sample()
		}
	}
}

// sample 执行一次平台采样并更新缓存值。
func (s *procSampler) sample() {
	if s == nil || s.platform == nil {
		return
	}
	raw := s.platform.sampleProc()

	// runtime.ReadMemStats 会触发一次 STW 暂停,因此在这里(后台循环)取一次并缓存,
	// 让 /metrics 抓取路径与 30s 同机直写都不触碰运行时锁。
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)

	s.mu.Lock()
	s.cpuPct = raw.CPUPercent
	s.cpuSecs = raw.CPUSeconds
	s.rssBytes = raw.RSSBytes
	s.rssOK = raw.RSSOK
	s.goroutines = runtime.NumGoroutine()
	s.heapAlloc = ms.HeapAlloc
	s.sysBytes = ms.Sys
	s.sampled = true
	s.mu.Unlock()
}

// snapshot 返回当前快照。nil 接收者安全:返回 CPU -1、RSS 不可用的快照。
//
// 已启动的采样器只读缓存值,不做任何 syscall / STW;未采样时走兜底路径补一次运行时指标。
// 无论哪条路径,StartTime 都必须是有效时间(零值会让 process_start_time_seconds 变成巨大负数)。
func (s *procSampler) snapshot() procStats {
	st := procStats{CPUPercent: -1, CPUSeconds: -1, StartTime: time.Now()}
	if s == nil {
		fillRuntimeStats(&st)
		return st
	}

	s.mu.RLock()
	st.CPUPercent = s.cpuPct
	st.CPUSeconds = s.cpuSecs
	st.RSSBytes = s.rssBytes
	st.RSSAvailable = s.rssOK
	st.Goroutines = s.goroutines
	st.HeapAllocBytes = s.heapAlloc
	st.SysBytes = s.sysBytes
	if !s.started.IsZero() {
		st.StartTime = s.started
	}
	sampled := s.sampled
	s.mu.RUnlock()

	if !sampled {
		fillRuntimeStats(&st)
	}
	return st
}

// fillRuntimeStats 读取 Go 运行时指标。会触发 STW,仅用于采样器尚未完成首次采样的兜底路径。
func fillRuntimeStats(st *procStats) {
	var ms runtime.MemStats
	runtime.ReadMemStats(&ms)
	st.Goroutines = runtime.NumGoroutine()
	st.HeapAllocBytes = ms.HeapAlloc
	st.SysBytes = ms.Sys
}

// cpuPercentFromDelta 把「CPU 时间增量 / 墙钟增量」换算为标准占用率(0-100)。
//
// GetProcessTimes / getrusage 返回的是所有核心的累计 CPU 时间:4 核打满时比值是
// 400%,不除以核心数会导致多核场景下数值虚高(进而让限流器过早降级)。
func cpuPercentFromDelta(deltaCPU, deltaWall int64) float64 {
	numCPU := float64(runtime.GOMAXPROCS(0))
	if numCPU <= 0 {
		numCPU = 1
	}
	ratio := float64(deltaCPU) / float64(deltaWall) / numCPU * 100
	if ratio > 100 {
		ratio = 100
	}
	if ratio < 0 {
		ratio = 0
	}
	return ratio
}
