//go:build !windows && !linux

package gateway

// stubProcSampler 用于没有进程资源采样实现的平台(生产目标为 Linux,本地开发为 Windows)。
// CPU / 常驻内存返回不可用,但 Go 运行时指标(goroutine / 堆 / Sys)仍然可用,
// 因此 /metrics 在这些平台不会缺少全部进程指标。
type stubProcSampler struct{}

func (stubProcSampler) sampleProc() platformProcSample {
	return platformProcSample{CPUSeconds: -1, CPUPercent: -1}
}

// newPlatformProcSampler 返回空实现采样器。
func newPlatformProcSampler() platformProcSampler {
	return stubProcSampler{}
}
