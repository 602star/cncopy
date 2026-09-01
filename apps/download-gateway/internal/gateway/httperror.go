package gateway

import "net/http"

// httpError 携带 HTTP 状态码与错误码,把业务校验失败映射为响应。
type httpError struct {
	status int
	code   string
	msg    string
}

func (e *httpError) Error() string { return e.code }

func httpErrorf(status int, code, msg string) *httpError {
	return &httpError{status: status, code: code, msg: msg}
}

// writeError 输出统一 JSON 错误。
func writeError(w http.ResponseWriter, status int, code, msg string) {
	writeJSON(w, status, map[string]any{"error": code, "message": msg})
}
