//go:build !windows && !linux

package gateway

// initPlatformCPU 非 Windows/Linux 平台不初始化 CPU 采样状态。
func initPlatformCPU(m *cpuMonitor) {}

// readCPU 非 Windows/Linux 平台返回 -1 表示不支持。
func readCPU(m *cpuMonitor) int {
	return -1
}