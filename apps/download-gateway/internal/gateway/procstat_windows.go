//go:build windows

package gateway

import (
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// procCPUTimes 跟踪进程累计 CPU 时间(内核态+用户态),用于计算采样窗口占用率。
// cpuMonitor(限流决策)与 procSampler(观测)共用这一实现,避免重复的 syscall 逻辑。
type procCPUTimes struct {
	prevCPUTicks int64
	prevTime     time.Time
}

// filetimeTicks 把 FILETIME 还原为原始 100ns 计数。
//
// 不能用 Filetime.Nanoseconds():它按「文件时间」语义把基数从 1601 换算到 1970,
// 而进程 CPU 时间是**时长**而非时间点,直接相减会在累加时产生约 -11644473600 秒的偏移。
// 原始计数在差值计算中会自然抵消,累计值也只需除以 1e7 即得秒数。
func filetimeTicks(ft windows.Filetime) int64 {
	return int64(ft.HighDateTime)<<32 + int64(ft.LowDateTime)
}

// sample 返回 (累计 CPU 秒数, 窗口内占用率 0-100)。
// 首次调用只填充基准,占用率返回 -1;采样失败时两者都为 -1。
func (p *procCPUTimes) sample() (float64, float64) {
	var creation, exit, kernel, user windows.Filetime
	if err := windows.GetProcessTimes(windows.CurrentProcess(), &creation, &exit, &kernel, &user); err != nil {
		return -1, -1
	}

	totalTicks := filetimeTicks(kernel) + filetimeTicks(user)
	seconds := float64(totalTicks) / 1e7
	now := time.Now()

	if p.prevTime.IsZero() {
		p.prevCPUTicks = totalTicks
		p.prevTime = now
		return seconds, -1
	}

	// 100ns 计数换算为纳秒,与 cpuPercentFromDelta 的口径一致。
	deltaCPU := (totalTicks - p.prevCPUTicks) * 100
	deltaWall := now.Sub(p.prevTime).Nanoseconds()

	p.prevCPUTicks = totalTicks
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

// procGetProcessMemoryInfo K32GetProcessMemoryInfo 由 kernel32 导出(Vista+),
// 因此无需依赖 psapi.dll。
var procGetProcessMemoryInfo = windows.NewLazySystemDLL("kernel32.dll").NewProc("K32GetProcessMemoryInfo")

// processMemoryCounters 对应 Windows PROCESS_MEMORY_COUNTERS 结构体(字段顺序/宽度固定)。
type processMemoryCounters struct {
	cb                         uint32
	pageFaultCount             uint32
	peakWorkingSetSize         uintptr
	workingSetSize             uintptr
	quotaPeakPagedPoolUsage    uintptr
	quotaPagedPoolUsage        uintptr
	quotaPeakNonPagedPoolUsage uintptr
	quotaNonPagedPoolUsage     uintptr
	pagefileUsage              uintptr
	peakPagefileUsage          uintptr
}

// readProcessRSS 返回本进程工作集(常驻内存)字节数。
func readProcessRSS() (uint64, bool) {
	var counters processMemoryCounters
	counters.cb = uint32(unsafe.Sizeof(counters))

	r, _, _ := procGetProcessMemoryInfo.Call(
		uintptr(windows.CurrentProcess()),
		uintptr(unsafe.Pointer(&counters)),
		uintptr(counters.cb),
	)
	if r == 0 {
		return 0, false
	}
	return uint64(counters.workingSetSize), true
}

// windowsProcSampler Windows 平台的进程资源采样实现。
type windowsProcSampler struct {
	cpu procCPUTimes
}

func (w *windowsProcSampler) sampleProc() platformProcSample {
	seconds, percent := w.cpu.sample()
	rss, ok := readProcessRSS()
	return platformProcSample{CPUSeconds: seconds, CPUPercent: percent, RSSBytes: rss, RSSOK: ok}
}

// newPlatformProcSampler 返回 Windows 平台采样器。
func newPlatformProcSampler() platformProcSampler {
	return &windowsProcSampler{}
}
