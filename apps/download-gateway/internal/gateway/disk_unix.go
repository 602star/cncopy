//go:build !windows

package gateway

import "golang.org/x/sys/unix"

// diskUsage 返回 dir 所在文件系统的使用比例(0-1)、已用字节、总字节。失败返回 -1。
func diskUsage(dir string) (usedRatio float64, usedBytes, totalBytes uint64) {
	var st unix.Statfs_t
	if err := unix.Statfs(dir, &st); err != nil {
		return -1, 0, 0
	}
	total := st.Blocks * uint64(st.Bsize)
	free := st.Bavail * uint64(st.Bsize)
	used := total - free
	if total == 0 {
		return -1, 0, 0
	}
	return float64(used) / float64(total), used, total
}
