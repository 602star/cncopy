package gateway

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"io"
	"net/http"
	"os"
	"strings"
)

// 统一 GitHub、控制库和网关实测摘要，不能将上游临时 URL 的 ETag 用作版本标识。
func assetETag(digest *string) string {
	if digest == nil {
		return ""
	}
	raw := strings.ToLower(strings.TrimSpace(*digest))
	raw = strings.TrimSpace(strings.TrimPrefix(strings.TrimPrefix(raw, "sha256:"), "sha256="))
	if len(raw) != sha256.Size*2 {
		return ""
	}
	if _, err := hex.DecodeString(raw); err != nil {
		return ""
	}
	return `"` + raw + `"`
}

func setAssetETag(w http.ResponseWriter, digest *string) {
	if tag := assetETag(digest); tag != "" {
		w.Header().Set("ETag", tag)
	}
}

// 只允许完全匹配的强校验器续传。跨节点缓存时间不可用作文件版本。
func normalizeResume(r *http.Request, a *Asset) {
	if v := r.Header.Get("If-Range"); v != "" && v != assetETag(a.Digest) {
		r.Header.Del("Range")
		r.Header.Del("If-Range")
	}
}

func (s *server) verifyBeforeSending(r *http.Request) bool {
	return s.cfg.StrictIntegrity || (r.Header.Get("Range") != "" && r.Header.Get("If-Range") != "")
}

// 校验和发送共用同一打开的文件，避免校验后路径被替换。
func verifyOpenFile(ctx context.Context, f *os.File, a *Asset) bool {
	h := sha256.New()
	buf := make([]byte, 128<<10)
	var total int64
	for ctx.Err() == nil {
		n, err := f.Read(buf)
		if n > 0 {
			total += int64(n)
			h.Write(buf[:n])
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return false
		}
	}
	if ctx.Err() != nil || (a.Size > 0 && total != a.Size) || assetETag(a.Digest) != `"`+hex.EncodeToString(h.Sum(nil))+`"` {
		return false
	}
	_, err := f.Seek(0, io.SeekStart)
	return err == nil
}
