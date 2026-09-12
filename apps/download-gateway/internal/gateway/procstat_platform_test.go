//go:build windows || linux

package gateway

import (
	"testing"
	"time"
)

// TestPlatformProcSamplerProducesSaneValues 覆盖**真实平台**采样路径(非 mock):
// 累计 CPU 秒数必须为正且单调、窗口占用率必须是 [0,100] 的有效值(空闲时是 0,不是 -1)、
// RSS 必须可读。这一条正是为了挡住两类真实缺陷:Filetime 基准偏移导致累计秒数为负、
// 空闲窗口被误判成「不可用」。
func TestPlatformProcSamplerProducesSaneValues(t *testing.T) {
	// 采样间隔调大到 1 小时:测试内只用手动 sample(),避免后台 ticker 干扰基准。
	s := newProcSamplerWith(newPlatformProcSampler(), time.Hour)
	stopped := false
	defer func() {
		if !stopped {
			s.stop()
		}
	}()

	// 首次采样只建立基准:占用率为 -1,但累计 CPU 秒数/RSS 必须已经可用。
	s.sample()
	first := s.snapshot()
	if first.CPUSeconds <= 0 {
		t.Errorf("CPUSeconds = %v, want > 0", first.CPUSeconds)
	}
	if first.CPUPercent != -1 {
		t.Errorf("首次采样 CPUPercent = %v, want -1(仅填充基准)", first.CPUPercent)
	}
	if !first.RSSAvailable || first.RSSBytes == 0 {
		t.Errorf("RSS = (available=%v, bytes=%d), want available 且 > 0", first.RSSAvailable, first.RSSBytes)
	}

	// 真实烧一段 CPU,保证窗口内 CPU 时间增量必然大于 0。
	deadline := time.Now().Add(300 * time.Millisecond)
	var acc uint64
	for time.Now().Before(deadline) {
		for i := 0; i < 50000; i++ {
			acc = acc*6364136223846793005 + 1442695040888963407
		}
	}
	_ = acc

	s.sample()
	second := s.snapshot()
	if second.CPUSeconds < first.CPUSeconds {
		t.Errorf("CPUSeconds 回退: %v < %v", second.CPUSeconds, first.CPUSeconds)
	}
	if second.CPUPercent <= 0 || second.CPUPercent > 100 {
		t.Errorf("CPUPercent = %v, want (0, 100](已真实消耗 CPU,不应为 -1/0)", second.CPUPercent)
	}
	if !second.RSSAvailable || second.RSSBytes == 0 {
		t.Errorf("RSS = (available=%v, bytes=%d), want available 且 > 0", second.RSSAvailable, second.RSSBytes)
	}

	stopped = true
	s.stop()
	s.stop() // 幂等
}
