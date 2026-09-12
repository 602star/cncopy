//go:build linux

package gateway

import (
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// procCPUTimes 通过 getrusage 跟踪进程累计 CPU 时间(用户态+内核态)。
// 与 Windows 实现保持同一语义:sample() 返回 (累计 CPU 秒数, 窗口内占用率)。
type procCPUTimes struct {
	prevCPU  time.Duration
	prevTime time.Time
}

// sample 返回 (累计 CPU 秒数, 窗口内占用率 0-100)。首次调用占用率返回 -1。
func (p *procCPUTimes) sample() (float64, float64) {
	var ru syscall.Rusage
	if err := syscall.Getrusage(syscall.RUSAGE_SELF, &ru); err != nil {
		return -1, -1
	}

	total := time.Duration(ru.Utime.Sec)*time.Second +
		time.Duration(ru.Utime.Usec)*time.Microsecond +
		time.Duration(ru.Stime.Sec)*time.Second +
		time.Duration(ru.Stime.Usec)*time.Microsecond
	seconds := total.Seconds()

	now := time.Now()
	if p.prevTime.IsZero() {
		p.prevCPU = total
		p.prevTime = now
		return seconds, -1
	}

	deltaCPU := (total - p.prevCPU).Nanoseconds()
	deltaWall := now.Sub(p.prevTime).Nanoseconds()

	p.prevCPU = total
	p.prevTime = now

	if deltaWall <= 0 {
		return seconds, -1
	}
	// 窗口内 CPU 时间增量为 0 = 进程完全空闲,是有效的 0%,不是「不可用」。
	if deltaCPU < 0 {
		deltaCPU = 0
	}
	return seconds, cpuPercentFromDelta(deltaCPU, deltaWall)
}

// readProcessRSS 读取 /proc/self/statm 的第二列(常驻页数)并换算为字节。
func readProcessRSS() (uint64, bool) {
	raw, err := os.ReadFile("/proc/self/statm")
	if err != nil {
		return 0, false
	}
	fields := strings.Fields(string(raw))
	if len(fields) < 2 {
		return 0, false
	}
	pages, err := strconv.ParseUint(fields[1], 10, 64)
	if err != nil {
		return 0, false
	}
	return pages * uint64(os.Getpagesize()), true
}

// linuxProcSampler Linux 平台的进程资源采样实现。
type linuxProcSampler struct {
	cpu procCPUTimes
}

func (l *linuxProcSampler) sampleProc() platformProcSample {
	seconds, percent := l.cpu.sample()
	rss, ok := readProcessRSS()
	return platformProcSample{CPUSeconds: seconds, CPUPercent: percent, RSSBytes: rss, RSSOK: ok}
}

// newPlatformProcSampler 返回 Linux 平台采样器。
func newPlatformProcSampler() platformProcSampler {
	return &linuxProcSampler{}
}
