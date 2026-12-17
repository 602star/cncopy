package gateway

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/cncopy/download-gateway/internal/contract"
)

const maxTicketLength = 512

// resolvedDownload 校验通过后的下载上下文。
type resolvedDownload struct {
	ticket   *Ticket
	asset    *Asset
	site     *Site
	cacheKey string
}

// 来源变化切换缓存空间。摘要单独校验，避免首次回填 SHA256 后再次回源。
func cacheKeyForAsset(a *Asset) string {
	identity := fmt.Sprintf("%d:%d:%d:%d:%s\x00%s", a.ProjectID, a.ReleaseID, a.GithubAssetID, a.Size, a.Name, a.BrowserDownloadURL)
	return fmt.Sprintf("asset:%d:%x", a.ID, sha256.Sum256([]byte(identity)))
}

func usableCache(obj *CacheObject, a *Asset) bool {
	if obj.Status != contract.CacheStatusReady || !time.Now().Before(obj.ExpiresAt) ||
		(a.Size > 0 && obj.Size != a.Size) || obj.Digest == nil || verifyDigest(a.Digest, *obj.Digest) != nil {
		return false
	}
	info, err := os.Stat(obj.Path)
	return err == nil && info.Mode().IsRegular() && info.Size() == obj.Size
}

// handleDownload 处理 GET/HEAD /d/{ticket}(§22.2/§22.3/§22.4)。
func (s *server) handleDownload(w http.ResponseWriter, r *http.Request) {
	// 排水模式:拒绝新请求
	if s.draining.Load() == 1 {
		s.rejectedAttempt(r, "DRAINING")
		w.Header().Set("Retry-After", "30")
		writeError(w, http.StatusServiceUnavailable, "DRAINING", "server is draining, please retry")
		return
	}

	// 连接限流:达到并发上限时拒绝,保护管理通道
	if !s.limiter.acquire() {
		s.rejectedAttempt(r, "TOO_MANY_REQUESTS")
		s.metrics.downloadThrottledTotal.Add(1)
		w.Header().Set("Retry-After", "5")
		writeError(w, http.StatusServiceUnavailable, "TOO_MANY_REQUESTS", "download capacity reached, please retry")
		return
	}
	defer s.limiter.release()

	// 禁止客户端提交 url/target/upstream 参数(SSRF/open-proxy 防护)。
	if hasForbiddenQueryParam(r) {
		writeError(w, http.StatusBadRequest, "INVALID_QUERY", "url/target/upstream query parameters are not allowed")
		return
	}

	token := r.PathValue("ticket")
	if token == "" || len(token) > maxTicketLength {
		writeError(w, http.StatusBadRequest, "INVALID_TICKET", "malformed ticket")
		return
	}

	key := s.proxyChargeKey(r, token)
	rd, err := s.resolveDownload(r.Context(), requestHost(r), token, key != "")
	if err != nil {
		var he *httpError
		if errors.As(err, &he) {
			writeError(w, he.status, he.code, he.msg)
		} else {
			slog.Error("download_resolve_error", "request_id", requestIDFrom(r.Context()), "error", err.Error())
			writeError(w, http.StatusInternalServerError, "INTERNAL", "internal error")
		}
		return
	}

	if s.cfg.StrictIntegrity && assetETag(rd.asset.Digest) == "" {
		writeError(w, http.StatusServiceUnavailable, "DIGEST_REQUIRED", "verified digest unavailable")
		return
	}
	normalizeResume(r, rd.asset)
	// 请求额度原子扣减(§8.4):仅真实下载 GET 计入;HEAD 探测不扣。
	// 可信代理重试必须在此验证扣次记录，其他请求照常扣减。
	if r.Method == http.MethodGet {
		if key == "" {
			key = "direct:" + newRequestID() + newRequestID()
		}
		if err := s.consumeRequest(r.Context(), rd.ticket, key); err != nil {
			if errors.Is(err, errTicketExhausted) {
				writeError(w, http.StatusForbidden, "TICKET_EXHAUSTED", "ticket request quota exhausted")
			} else {
				slog.Error("ticket_consume_error", "request_id", requestIDFrom(r.Context()), "ticket_id", rd.ticket.ID, "error", err.Error())
				writeError(w, http.StatusServiceUnavailable, "DB_BUSY", "temporarily unable to update ticket quota")
			}
			return
		}
		stopRenewal := s.renewCharge(rd.ticket.ID, key)
		defer stopRenewal()
	}

	s.metrics.activeDownloads.Add(1)
	defer s.metrics.activeDownloads.Add(-1)

	// 外层计数包裹器:统计本请求发送给客户端的字节数(用于事件 bytes_sent)。
	attempt := s.beginAttempt(r, rd.ticket.ID, key)
	cw := &countingWriter{ResponseWriter: w, onHeader: attempt.setHeader}
	w = cw

	// 事件上报上下文(best-effort):由各 serve 路径设置 cache_mode/outcome/originBytes/cacheBytes。
	cip := s.clientIP(r)
	res := downloadResult{
		siteID:    rd.site.ID,
		assetID:   rd.asset.ID,
		ticketID:  rd.ticket.ID,
		codeID:    rd.ticket.CodeID,
		channel:   "direct",
		ipHash:    hashIP(cip),
		requests:  1,
		startedAt: time.Now(),
	}
	if r.Method == http.MethodGet && s.events.Load() != nil {
		if err := s.ticketDB.QueryRowContext(r.Context(), "PRAGMA user_version").Scan(&res.generation); err != nil {
			res.generation = -1
		}
	}
	if r.Header.Get("Range") != "" {
		res.ranges = 1
	}
	res.userAgentClass = classifyUserAgent(r.Header.Get("User-Agent"))
	if s.geoip != nil {
		res.country = s.geoip.lookupCountry(cip)
		res.city = s.geoip.lookupCity(cip)
		res.asnOrg = s.geoip.lookupASNOrg(cip)
	}
	// 将结果指针注入 context,供 serveMiss/passthroughRange 精确回写 outcome。
	r = r.WithContext(withResult(r.Context(), &res))
	defer func() {
		res.bytesSent = cw.n
		refunded := false
		if res.outcome == "success" && cw.clientAborted(r.Context()) {
			res.outcome = "CLIENT_ABORT"
		}
		if cw.status >= 400 && res.outcome == "success" {
			res.outcome = fmt.Sprintf("HTTP_%d", cw.status)
		}
		if r.Method == http.MethodGet {
			// 错误响应中的 JSON 不属于下载内容。已收到文件后主动中断仍计次。
			delivered := cw.status == http.StatusOK || cw.status == http.StatusPartialContent
			confirm := delivered && (res.outcome == "success" || (res.outcome == "CLIENT_ABORT" && cw.n > 0))
			var err error
			refunded, err = s.settleRequest(rd.ticket.ID, key, confirm)
			if err != nil {
				s.metrics.settlementErrors.Add(1)
				slog.Error("ticket_settle_failed", "ticket_id", rd.ticket.ID, "error", err)
			}
			if !delivered {
				res.bytesSent = 0
			}
		}
		attempt.finish(res.bytesSent, res.outcome, refunded)
		if r.Method == http.MethodGet {
			s.recordDownload(res)
		}
	}()

	// 手动上传资产：local:// 直接读本地磁盘，不进 GitHub 回源、也不走缓存。
	if isLocalAsset(rd.asset) {
		res.cacheMode = "LOCAL"
		res.outcome = "success"
		s.serveLocal(w, r, rd)
		return
	}

	// 缓存 HIT 判定(§22.5):READY && 文件存在 && 未过期。
	obj, err := s.cache.Get(r.Context(), rd.cacheKey)
	if err == nil && usableCache(obj, rd.asset) {
		res.cacheMode = "HIT"
		res.outcome = "success"
		s.serveHit(w, r, rd, obj)
		return
	}
	s.metrics.cacheMissTotal.Add(1)
	res.cacheMode = "MISS"
	if err == nil {
		// READY 但过期 / 文件缺失 / 损坏 → invalidate → MISS。
		if invErr := s.cache.Invalidate(r.Context(), rd.cacheKey); invErr != nil {
			slog.Warn("cache_invalidate_error", "cache_key", rd.cacheKey, "error", invErr.Error())
		}
	}
	// HEAD 探测不扣减配额,MISS 时直接基于控制库元数据返回头信息,禁止触发完整上游回源拉取。
	if r.Method == http.MethodHead {
		contentType := nullableString(rd.asset.ContentType)
		if contentType == "" {
			contentType = "application/octet-stream"
		}
		w.Header().Set("Content-Type", contentType)
		w.Header().Set("Content-Disposition", contentDisposition(rd.asset.Name))
		w.Header().Set("Accept-Ranges", "bytes")
		w.Header().Set("X-Cache", "MISS")
		if rd.asset.Size > 0 {
			w.Header().Set("Content-Length", strconv.FormatInt(rd.asset.Size, 10))
		}
		setAssetETag(w, rd.asset.Digest)
		res.outcome = "success"
		w.WriteHeader(http.StatusOK)
		return
	}
	// 带版本的续传与严格校验均需先验证完整对象。
	if r.Header.Get("Range") != "" && !s.verifyBeforeSending(r) && !strings.Contains(r.Header.Get("Range"), ",") {
		res.cacheMode = "BYPASS"
		res.outcome = "success"
		s.passthroughRange(w, r, rd)
		return
	}
	res.outcome = "success"
	s.serveMiss(w, r, rd)
}

// 客户端读完 Content-Length 后立即关闭连接，可能早于延迟结算。
// 仅完整写出且没有写错误的 200/206 可忽略这次取消，分段按响应长度判断。
func (cw *countingWriter) clientAborted(ctx context.Context) bool {
	if cw.err != nil {
		return true
	}
	if ctx.Err() == nil {
		return false
	}
	if cw.status != http.StatusOK && cw.status != http.StatusPartialContent {
		return true
	}
	length, err := strconv.ParseInt(cw.Header().Get("Content-Length"), 10, 64)
	return err != nil || length <= 0 || cw.n != length
}

// resolveDownload 执行完整校验链,返回下载上下文。
func (s *server) resolveDownload(ctx context.Context, host, token string, retry bool) (*resolvedDownload, error) {
	hash := hashTicketToken(s.cfg.TicketSigningSecret, token)
	tk, err := s.repo.FindTicketByTokenHash(ctx, hash)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil, httpErrorf(http.StatusNotFound, "TICKET_NOT_FOUND", "ticket not found")
		}
		return nil, err
	}

	if err := validateTicket(tk, time.Now()); err != nil && !(retry && (err == errTicketConsumed || err == errTicketExhausted)) {
		return nil, ticketHTTPError(err)
	}

	asset, err := s.repo.FindAssetByID(ctx, tk.AssetID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil, httpErrorf(http.StatusNotFound, "ASSET_NOT_FOUND", "asset not found")
		}
		return nil, err
	}

	site, err := s.repo.FindSiteByID(ctx, tk.SiteID)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			return nil, httpErrorf(http.StatusNotFound, "SITE_NOT_FOUND", "site not found")
		}
		return nil, err
	}
	if site.Status != contract.SiteStatusActive {
		return nil, httpErrorf(http.StatusForbidden, "SITE_INACTIVE", "site is not active")
	}

	// 跨租户:asset 必须属于 ticket 站点的 project。
	if asset.ProjectID != site.ProjectID {
		return nil, httpErrorf(http.StatusForbidden, "ASSET_SCOPE_MISMATCH", "asset does not belong to site project")
	}

	// Download Host 与 Ticket Site 一致性(§22.3)。
	// 本地开发可经 GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS 放宽 loopback/私有 IP。
	if !(s.cfg.AllowLocalDownloadHosts && isLocalOrPrivateHost(host)) {
		hosts, err := s.repo.FindDownloadHostsBySiteID(ctx, tk.SiteID)
		if err != nil {
			return nil, err
		}
		if !hostAllowed(hosts, host) {
			return nil, httpErrorf(http.StatusForbidden, "DOWNLOAD_HOST_MISMATCH", "download host does not match ticket site")
		}
	}

	return &resolvedDownload{
		ticket:   tk,
		asset:    asset,
		site:     site,
		cacheKey: cacheKeyForAsset(asset),
	}, nil
}

func ticketHTTPError(err error) *httpError {
	switch err {
	case errTicketExpired:
		return httpErrorf(http.StatusGone, "TICKET_EXPIRED", "ticket expired")
	case errTicketInactive:
		return httpErrorf(http.StatusForbidden, "TICKET_INACTIVE", "ticket inactive")
	case errTicketConsumed:
		return httpErrorf(http.StatusForbidden, "TICKET_CONSUMED", "ticket consumed")
	case errTicketExhausted:
		return httpErrorf(http.StatusForbidden, "TICKET_EXHAUSTED", "ticket exhausted")
	default:
		return httpErrorf(http.StatusForbidden, "TICKET_INVALID", "ticket invalid")
	}
}

// requestHost 归一化请求 Host(去端口、小写)。
func requestHost(r *http.Request) string {
	host := r.Host
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	return strings.ToLower(strings.TrimSpace(host))
}

func hostAllowed(hosts []DownloadHost, host string) bool {
	for _, h := range hosts {
		if h.Hostname == host {
			return true
		}
	}
	return false
}

// isLocalOrPrivateHost 判断请求 Host 是否为本地回环或私有网段地址。
// 仅用于 GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS 的本地联调放宽,生产默认关闭。
func isLocalOrPrivateHost(host string) bool {
	h := strings.ToLower(strings.TrimSpace(host))
	if h == "localhost" {
		return true
	}
	ip := net.ParseIP(h)
	if ip == nil {
		return false
	}
	return ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast()
}

func hasForbiddenQueryParam(r *http.Request) bool {
	for key := range r.URL.Query() {
		switch strings.ToLower(key) {
		case "url", "target", "upstream":
			return true
		}
	}
	return false
}

func nullableString(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}
