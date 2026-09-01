//go:build windows

package gateway

import (
	"runtime"
	"time"

	"golang.org/x/sys/windows"
)

// platformCPUState 保存 Windows 进程 CPU 采样基准值。
type platformCPUState struct {
	prevKernel windows.Filetime
	prevUser   windows.Filetime
	prevTime   time.Time
}

// initPlatformCPU 初始化平台相关的 CPU 采样状态。
func initPlatformCPU(m *cpuMonitor) {
	m.platform = &platformCPUState{}
}

// readCPU 读取当前进程 CPU 占用百分比(0-100)。首次调用返回 -1(仅填充基准)。
// 返回值已除以 GOMAXPROCS,表示进程占 Go 调度器可用 CPU 的比例。
func readCPU(m *cpuMonitor) int {
	state := m.platform.(*platformCPUState)

	var creation, exit, kernel, user windows.Filetime
	handle := windows.CurrentProcess()
	if err := windows.GetProcessTimes(handle, &creation, &exit, &kernel, &user); err != nil {
		return -1
	}

	now := time.Now()

	if state.prevKernel.Nanoseconds() == 0 {
		// 首次采样,仅保存基准
		state.prevKernel = kernel
		state.prevUser = user
		state.prevTime = now
		return -1
	}

	// 计算 CPU 时间增量(纳秒)
	deltaKernel := kernel.Nanoseconds() - state.prevKernel.Nanoseconds()
	deltaUser := user.Nanoseconds() - state.prevUser.Nanoseconds()
	deltaCPU := deltaKernel + deltaUser

	// 计算墙钟时间增量
	deltaWall := now.Sub(state.prevTime).Nanoseconds()

	// 更新基准
	state.prevKernel = kernel
	state.prevUser = user
	state.prevTime = now

	if deltaWall <= 0 || deltaCPU <= 0 {
		return -1
	}

	// 除以 GOMAXPROCS 得到标准 CPU 占用百分比(0-100)
	// GetProcessTimes 返回的是所有核心的累计 CPU 时间,
	// 不除以核心数会导致多核场景下过早触发降级。
	numCPU := float64(runtime.GOMAXPROCS(0))
	if numCPU <= 0 {
		numCPU = 1
	}
	ratio := float64(deltaCPU) / float64(deltaWall) / numCPU * 100
	if ratio > 100 {
		ratio = 100
	}
	return int(ratio)
}