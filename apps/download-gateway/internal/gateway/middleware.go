package gateway

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"io"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type contextKey string

const requestIDKey contextKey = "request_id"

var requestIDSanitizeRe = regexp.MustCompile(`[^A-Za-z0-9._-]`)

// requestIDMiddleware 为每个请求注入 request_id:优先回显经净化的 X-Request-Id,
// 否则生成新 id;同时写入响应头与 context,供后续 handler 与日志关联。
func requestIDMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := sanitizeRequestID(r.Header.Get("X-Request-Id"))
		if id == "" {
			id = newRequestID()
		}
		w.Header().Set("X-Request-Id", id)
		ctx := context.WithValue(r.Context(), requestIDKey, id)
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// requestIDFrom 从 context 取出 request_id(未注入时返回空串)。
func requestIDFrom(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey).(string)
	return id
}

// newRequestID 生成 16 位 hex(8 字节 CSPRNG);极不可能失败时回退到时间戳。
func newRequestID() string {
	var b [8]byte
	if _, err := rand.Read(b[:]); err == nil {
		return hex.EncodeToString(b[:])
	}
	return strconv.FormatInt(time.Now().UnixNano(), 36)
}

// sanitizeRequestID 只保留 [A-Za-z0-9._-],并限制 64 字符,防止 header 注入/日志污染。
func sanitizeRequestID(s string) string {
	s = requestIDSanitizeRe.ReplaceAllString(s, "")
	if len(s) > 64 {
		s = s[:64]
	}
	return s
}

// redactPath 对敏感路径做脱敏:Ticket 是凭据,/d/{ticket} 绝不落日志。
func redactPath(p string) string {
	if strings.HasPrefix(p, "/d/") {
		return "/d/[redacted]"
	}
	return p
}

type statusRecorder struct {
	http.ResponseWriter
	status  int
	bytes   int64
	metrics *metrics
}

func (r *statusRecorder) Unwrap() http.ResponseWriter {
	return r.ResponseWriter
}

func (r *statusRecorder) WriteHeader(code int) {
	r.status = code
	r.ResponseWriter.WriteHeader(code)
}

func (r *statusRecorder) Write(b []byte) (int, error) {
	n, err := r.ResponseWriter.Write(b)
	r.recordBytes(int64(n))
	return n, err
}

func (r *statusRecorder) recordBytes(n int64) {
	r.bytes += n
	if r.metrics != nil {
		r.metrics.clientBytes.Add(n)
	}
}

func (r *statusRecorder) ReadFrom(src io.Reader) (int64, error) {
	// 长下载不能等请求结束再计数。分块转发，保留底层 ReaderFrom 的零拷贝能力。
	if _, ok := r.ResponseWriter.(io.ReaderFrom); ok {
		var total int64
		for {
			n, err := io.CopyN(r.ResponseWriter, src, 1<<20)
			total += n
			r.recordBytes(n)
			if err == io.EOF {
				return total, nil
			}
			if err != nil {
				return total, err
			}
		}
	}
	return io.Copy(struct{ io.Writer }{r}, src)
}

// loggingMiddleware 输出访问日志:request_id/method/path(脱敏)/status/duration/client_ip/remote,并统计 client_bytes。
func loggingMiddleware(next http.Handler, m *metrics, ipRes *clientIPResolver) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w, status: http.StatusOK, metrics: m}
		next.ServeHTTP(rec, r)

		slog.Info("http_request",
			"request_id", requestIDFrom(r.Context()),
			"method", r.Method,
			"path", redactPath(r.URL.Path),
			"status", rec.status,
			"bytes", rec.bytes,
			"duration_ms", float64(time.Since(start).Microseconds())/1000.0,
			"client_ip", ipRes.resolve(r),
			"remote", r.RemoteAddr,
		)
	})
}
