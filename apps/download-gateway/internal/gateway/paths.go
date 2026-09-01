package gateway

import (
	"crypto/sha256"
	"encoding/hex"
	"path/filepath"
)

// cacheKeyHash 生成 cache_key 的文件系统安全哈希(hex)。cache_key 含 ":" 等
// 在 Windows 文件名中非法,故落盘一律用哈希。
func cacheKeyHash(cacheKey string) string {
	sum := sha256.Sum256([]byte(cacheKey))
	return hex.EncodeToString(sum[:])
}

// cacheObjectPath 计算提交后的对象路径:objects/ab/cd/<hash>。
func cacheObjectPath(cacheRoot, cacheKey string) string {
	h := cacheKeyHash(cacheKey)
	return filepath.Join(cacheRoot, "objects", h[:2], h[2:4], h)
}

// cachePartialPath 计算 partial 路径:partial/<hash>.part。
func cachePartialPath(cacheRoot, cacheKey string) string {
	return filepath.Join(cacheRoot, "partial", cacheKeyHash(cacheKey)+".part")
}
