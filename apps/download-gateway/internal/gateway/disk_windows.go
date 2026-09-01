//go:build windows

package gateway

import "golang.org/x/sys/windows"

// diskUsage 返回 dir 所在文件系统的使用比例(0-1)、已用字节、总字节。失败返回 -1。
func diskUsage(dir string) (usedRatio float64, usedBytes, totalBytes uint64) {
	path, err := windows.UTF16PtrFromString(dir)
	if err != nil {
		return -1, 0, 0
	}
	var freeAvail, total, totalFree uint64
	if err := windows.GetDiskFreeSpaceEx(path, &freeAvail, &total, &totalFree); err != nil {
		return -1, 0, 0
	}
	if total == 0 {
		return -1, 0, 0
	}
	used := total - freeAvail
	return float64(used) / float64(total), used, total
}
