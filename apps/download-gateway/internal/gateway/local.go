package gateway

import (
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

// localScheme 手动上传资产在 browser_download_url / UPLOAD distribution.url 中的内部标记。
// 与 packages/shared/src/local-url.ts 的 LOCAL_SCHEME 契约一致。
const localScheme = "local://"

// isLocalAsset 判断资产是否为手动上传（browser_download_url 以 local:// 开头）。
func isLocalAsset(a *Asset) bool {
	return strings.HasPrefix(a.BrowserDownloadURL, localScheme)
}

// localRelativePath 解析 local://{projectId}/{fileName} 为相对路径 {projectId}/{fileName}。
// 逐段校验：projectId 须为正整数字符串；fileName 拒绝空、"."、".."、路径分隔符与
// 控制字符。非法返回空串。
func localRelativePath(url string) string {
	if !strings.HasPrefix(url, localScheme) {
		return ""
	}
	rest := strings.TrimPrefix(url, localScheme)
	slash := strings.Index(rest, "/")
	if slash <= 0 {
		return ""
	}
	projectID := rest[:slash]
	fileName := rest[slash+1:]
	if !isAllDigits(projectID) {
		return ""
	}
	if n, err := strconv.ParseInt(projectID, 10, 64); err != nil || n <= 0 {
		return ""
	}
	if !safeLocalFileName(fileName) {
		return ""
	}
	return projectID + "/" + fileName
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, c := range s {
		if c < '0' || c > '9' {
			return false
		}
	}
	return true
}

func safeLocalFileName(name string) bool {
	if name == "" || name == "." || name == ".." {
		return false
	}
	if strings.ContainsAny(name, "/\\") {
		return false
	}
	for _, r := range name {
		if r < 0x20 {
			return false
		}
	}
	return true
}

// pathWithinRoot 判断 abs 是否严格落在 root 目录内（不含 root 自身）。
func pathWithinRoot(root, abs string) bool {
	root = filepath.Clean(root)
	abs = filepath.Clean(abs)
	rel, err := filepath.Rel(root, abs)
	if err != nil {
		return false
	}
	if rel == "." {
		return false
	}
	return rel != ".." && !strings.HasPrefix(rel, ".."+string(filepath.Separator))
}

// serveLocal 从本地磁盘服务手动上传资产（§手动上传功能设计）。
// 复用 http.ServeContent 获得 Range/206、If-Range、Content-Length；不进入
// GitHub 回源，也不走缓存落盘。
func (s *server) serveLocal(w http.ResponseWriter, r *http.Request, rd *resolvedDownload) {
	s.metrics.localHitsTotal.Add(1)

	rel := localRelativePath(rd.asset.BrowserDownloadURL)
	if rel == "" {
		writeError(w, http.StatusGone, "LOCAL_FILE_MISSING", "invalid local asset path")
		return
	}

	root := filepath.Clean(s.cfg.UploadRoot)
	abs := filepath.Join(root, filepath.FromSlash(rel))
	if !pathWithinRoot(root, abs) {
		writeError(w, http.StatusGone, "LOCAL_FILE_MISSING", "local asset path escapes upload root")
		return
	}

	rootDir, err := os.OpenRoot(root)
	if err != nil {
		if os.IsNotExist(err) {
			writeError(w, http.StatusGone, "LOCAL_FILE_MISSING", "upload root missing")
		} else {
			slog.Error("local_root_open_error", "request_id", requestIDFrom(r.Context()), "root", root, "error", err.Error())
			writeError(w, http.StatusInternalServerError, "INTERNAL", "internal error")
		}
		return
	}
	defer rootDir.Close()

	f, err := rootDir.Open(rel)
	if err != nil {
		if os.IsNotExist(err) {
			writeError(w, http.StatusGone, "LOCAL_FILE_MISSING", "local asset file missing")
		} else {
			slog.Warn("local_open_error", "request_id", requestIDFrom(r.Context()), "path", abs, "error", err.Error())
			writeError(w, http.StatusGone, "LOCAL_FILE_MISSING", "local asset inaccessible")
		}
		return
	}
	defer f.Close()

	fi, err := f.Stat()
	if err != nil {
		slog.Error("local_stat_error", "request_id", requestIDFrom(r.Context()), "path", abs, "error", err.Error())
		writeError(w, http.StatusInternalServerError, "INTERNAL", "internal error")
		return
	}
	if !fi.Mode().IsRegular() {
		writeError(w, http.StatusGone, "LOCAL_FILE_MISSING", "local asset is not a regular file")
		return
	}

	if rd.asset.Size > 0 && fi.Size() != rd.asset.Size {
		s.metrics.digestErrors.Add(1)
		setOutcome(r.Context(), "DIGEST_FAIL")
		writeError(w, http.StatusBadGateway, "SIZE_MISMATCH", "unexpected local file size")
		return
	}

	if s.verifyBeforeSending(r) && r.Method != http.MethodHead && !verifyOpenFile(r.Context(), f, rd.asset) {
		s.metrics.digestErrors.Add(1)
		setOutcome(r.Context(), "DIGEST_FAIL")
		writeError(w, http.StatusBadGateway, "DIGEST_FAIL", "local file verification failed")
		return
	}
	contentType := nullableString(rd.asset.ContentType)
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", contentDisposition(rd.asset.Name))
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("X-Cache", "LOCAL")
	setAssetETag(w, rd.asset.Digest)

	cw := &countingWriter{ResponseWriter: w}
	http.ServeContent(cw, r, filepath.Base(abs), fi.ModTime(), f)
	s.metrics.localBytes.Add(cw.n)
}
