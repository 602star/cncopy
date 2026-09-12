package gateway

import (
	"runtime"
	"strings"
	"testing"
	"time"
)

// fakePlatformProcSampler 返回固定采样值,用于验证采样器与指标输出,不依赖真实平台。
type fakePlatformProcSampler struct {
	raw platformProcSample
}

func (f fakePlatformProcSampler) sampleProc() platformProcSample { return f.raw }

func TestProcSamplerStoresPlatformSample(t *testing.T) {
	fake := fakePlatformProcSampler{raw: platformProcSample{
		CPUSeconds: 42.5,
		CPUPercent: 33.25,
		RSSBytes:   128 * 1024 * 1024,
		RSSOK:      true,
	}}
	s := newProcSamplerWith(fake, time.Minute)

	s.sample()
	st := s.snapshot()

	if st.CPUPercent != 33.25 {
		t.Errorf("CPUPercent = %v, want 33.25", st.CPUPercent)
	}
	if st.CPUSeconds != 42.5 {
		t.Errorf("CPUSeconds = %v, want 42.5", st.CPUSeconds)
	}
	if !st.RSSAvailable {
		t.Error("RSSAvailable = false, want true")
	}
	if st.RSSBytes != 128*1024*1024 {
		t.Errorf("RSSBytes = %d, want %d", st.RSSBytes, 128*1024*1024)
	}
	if st.Goroutines <= 0 {
		t.Errorf("Goroutines = %d, want > 0", st.Goroutines)
	}
	if st.HeapAllocBytes == 0 {
		t.Error("HeapAllocBytes = 0, want > 0")
	}
	if st.StartTime.IsZero() {
		t.Error("StartTime is zero, want process start time")
	}
}

func TestProcSamplerUnavailablePlatform(t *testing.T) {
	// 平台不支持时:CPU 报 -1、RSS 不可用,但快照本身仍然有效(Go 运行时指标可用)。
	s := newProcSamplerWith(fakePlatformProcSampler{raw: platformProcSample{CPUSeconds: -1, CPUPercent: -1}}, time.Minute)
	s.sample()
	st := s.snapshot()

	if st.CPUPercent != -1 {
		t.Errorf("CPUPercent = %v, want -1 (unavailable)", st.CPUPercent)
	}
	if st.RSSAvailable {
		t.Error("RSSAvailable = true, want false")
	}
	if st.Goroutines <= 0 {
		t.Errorf("Goroutines = %d, want > 0 even without platform support", st.Goroutines)
	}
}

func TestProcSamplerNilSafe(t *testing.T) {
	var s *procSampler

	// 未装配采样器时 /metrics 仍应能取到快照,而不是 panic。
	st := s.snapshot()
	if st.CPUPercent != -1 || st.CPUSeconds != -1 {
		t.Errorf("nil sampler CPU = (%v, %v), want (-1, -1)", st.CPUPercent, st.CPUSeconds)
	}
	if st.RSSAvailable {
		t.Error("nil sampler RSSAvailable = true, want false")
	}

	// start/stop 在 nil 接收者上必须是空操作。
	s.start()
	s.stop()
}

// TestProcSamplerSnapshotAlwaysHasStartTime 锁住一个容易回归的边界:
// StartTime 一旦为零值,process_start_time_seconds 会变成巨大负数(公元 1 年)。
// 未采样 / nil 接收者这两条兜底路径都必须回退到「当前时间」而非零值。
func TestProcSamplerSnapshotAlwaysHasStartTime(t *testing.T) {
	cases := map[string]*procSampler{
		"nil receiver":  nil,
		"never sampled": newProcSamplerWith(fakePlatformProcSampler{}, time.Hour),
		"after start":   newProcSamplerWith(fakePlatformProcSampler{}, time.Hour),
	}
	// after start 场景额外采样一次
	for name, s := range cases {
		if name == "after start" {
			s.sample()
		}
		st := s.snapshot()
		if st.StartTime.IsZero() {
			t.Errorf("%s: StartTime is zero, want valid time", name)
			continue
		}
		if st.StartTime.Unix() < 0 {
			t.Errorf("%s: StartTime.Unix() = %d, want >= 0", name, st.StartTime.Unix())
		}
		if st.Goroutines <= 0 {
			t.Errorf("%s: Goroutines = %d, want > 0", name, st.Goroutines)
		}
	}
}

func TestProcSamplerStartStopIsIdempotent(t *testing.T) {
	s := newProcSamplerWith(fakePlatformProcSampler{raw: platformProcSample{CPUSeconds: 1, CPUPercent: 5, RSSBytes: 1, RSSOK: true}}, 10*time.Millisecond)

	s.start()
	// stop 需幂等(重复调用不得 panic:close 已关闭的 channel)。
	s.stop()
	s.stop()

	if !s.snapshot().RSSAvailable {
		t.Error("RSSAvailable = false, want true (start 时立即采样一次)")
	}
}

func TestCPUPercentFromDeltaNormalizesByCores(t *testing.T) {
	cores := int64(runtime.GOMAXPROCS(0))
	if cores < 1 {
		cores = 1
	}
	const deltaWall = int64(time.Second)

	// N 核上跑满:CPU 时间增量 = N × 墙钟增量 → 归一后应为 100%,而不是 N×100%。
	got := cpuPercentFromDelta(deltaWall*cores, deltaWall)
	if got < 99.9 || got > 100.1 {
		t.Errorf("cpuPercentFromDelta(saturated on %d cores) = %v, want ~100", cores, got)
	}

	// 半负载:deltaCPU = N/2 × deltaWall → 50%。
	got = cpuPercentFromDelta(deltaWall*cores/2, deltaWall)
	if got < 49.9 || got > 50.1 {
		t.Errorf("cpuPercentFromDelta(half load) = %v, want ~50", got)
	}

	// 超量(超过核心数)必须被截到 100%,不得溢出成 400%。
	got = cpuPercentFromDelta(deltaWall*cores*4, deltaWall)
	if got != 100 {
		t.Errorf("cpuPercentFromDelta(over) = %v, want 100", got)
	}
}

func TestPrometheusStateExposesProcessMetrics(t *testing.T) {
	m := &metrics{}
	m.activeDownloads.Store(3)

	var sb strings.Builder
	m.writePrometheus(&sb, prometheusState{
		cacheDiskRatio: 0.42,
		proc: procStats{
			CPUPercent:     12.5,
			CPUSeconds:     8.25,
			RSSBytes:       64 * 1024 * 1024,
			RSSAvailable:   true,
			Goroutines:     17,
			HeapAllocBytes: 2 * 1024 * 1024,
			SysBytes:       9 * 1024 * 1024,
			StartTime:      time.Unix(1700000000, 0),
		},
		concurrencyLimit: 100,
		concurrencyInUse: 3,
		cpuThrottled:     true,
	})
	out := sb.String()

	for _, want := range []string{
		"process_cpu_percent 12.5",
		"process_cpu_seconds_total 8.25",
		"process_resident_memory_bytes 67108864",
		"process_resident_memory_supported 1",
		"process_start_time_seconds 1.7e+09",
		"go_goroutines 17",
		"download_concurrency_limit 100",
		"download_concurrency_in_use 3",
		"cpu_throttled 1",
		"active_downloads 3",
	} {
		if !strings.Contains(out, want) {
			t.Errorf("missing metric %q in /metrics output:\n%s", want, out)
		}
	}
}

func TestPrometheusStateOmitsUnavailableRSS(t *testing.T) {
	m := &metrics{}

	var sb strings.Builder
	m.writePrometheus(&sb, prometheusState{proc: procStats{CPUPercent: -1, CPUSeconds: -1}})
	out := sb.String()

	if strings.Contains(out, "process_resident_memory_bytes") {
		t.Errorf("RSS 不可用时不应输出 process_resident_memory_bytes:\n%s", out)
	}
	if !strings.Contains(out, "process_resident_memory_supported 0") {
		t.Errorf("应显式暴露 process_resident_memory_supported 0:\n%s", out)
	}
	if !strings.Contains(out, "process_cpu_percent -1") {
		t.Errorf("CPU 未知时应输出 -1:\n%s", out)
	}
	// counter 不得出现负值:累计 CPU 未知时整行(含 TYPE)都不应输出。
	if strings.Contains(out, "process_cpu_seconds_total") {
		t.Errorf("累计 CPU 未知时不应输出 process_cpu_seconds_total:\n%s", out)
	}
}
