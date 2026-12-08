package gateway

import (
	"encoding/json"
	"net/http"
)

// newHandler 返回合并的 HTTP handler(单端口模式,向后兼容)。
// 当启用管理端口时,使用 newDownloadHandler + newMgmtHandler 分别注册。
func newHandler(s *server) http.Handler {
	mux := http.NewServeMux()
	registerMgmtRoutes(mux, s)
	registerDownloadRoutes(mux, s)
	return wrapMiddleware(mux, s.metrics, s.ipResolver)
}

// newDownloadHandler 返回仅含下载路由的 handler(下载端口,仅 /d/{ticket})。
func newDownloadHandler(s *server) http.Handler {
	mux := http.NewServeMux()
	registerDownloadRoutes(mux, s)
	return wrapMiddleware(mux, s.metrics, s.ipResolver)
}

// newMgmtHandler 返回仅含管理路由的 handler(管理端口:健康检查/指标/内部 API)。
func newMgmtHandler(s *server) http.Handler {
	mux := http.NewServeMux()
	registerMgmtRoutes(mux, s)
	return wrapMiddleware(mux, s.metrics, s.ipResolver)
}

// registerMgmtRoutes 注册管理路由到 mux。
func registerMgmtRoutes(mux *http.ServeMux, s *server) {
	mux.HandleFunc("/healthz", healthHandler)
	mux.HandleFunc("/readyz", s.readyHandler)
	mux.HandleFunc("/metrics", s.metricsHandler)
	// 内部 API
	mux.HandleFunc("POST /internal/cache/purge", s.purgeHandler)
	mux.HandleFunc("POST /internal/drain", s.drainHandler)
	mux.HandleFunc("GET /internal/drain", s.drainHandler)
}

// registerDownloadRoutes 注册下载路由到 mux。
func registerDownloadRoutes(mux *http.ServeMux, s *server) {
	mux.HandleFunc("GET /d/{ticket}", s.handleDownload)
	mux.HandleFunc("HEAD /d/{ticket}", s.handleDownload)
}

// wrapMiddleware 包装标准中间件链。
func wrapMiddleware(h http.Handler, m *metrics, ipRes *clientIPResolver) http.Handler {
	h = loggingMiddleware(h, m, ipRes)
	h = requestIDMiddleware(h)
	return h
}

func healthHandler(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}