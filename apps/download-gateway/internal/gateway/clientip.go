package gateway

import (
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strings"
)

// cloudflareCIDRs Cloudflare 官方回源段（https://www.cloudflare.com/ips-v4, /ips-v6），
// 与 packages/shared/src/client-ip.ts 保持一致。
var cloudflareCIDRs = []string{
	// IPv4
	"173.245.48.0/20",
	"103.21.244.0/22",
	"103.22.200.0/22",
	"103.31.4.0/22",
	"141.101.64.0/18",
	"108.162.192.0/18",
	"190.93.240.0/20",
	"188.114.96.0/20",
	"197.234.240.0/22",
	"198.41.128.0/17",
	"162.158.0.0/15",
	"104.16.0.0/13",
	"104.24.0.0/14",
	"172.64.0.0/13",
	"131.0.72.0/22",
	// IPv6
	"2400:cb00::/32",
	"2606:4700::/32",
	"2803:f800::/32",
	"2405:b500::/32",
	"2405:8100::/32",
	"2a06:98c0::/29",
	"2c0f:f248::/32",
}

// internalProxyCIDRs 默认内置可信本地/私网代理段（回环 + RFC1918 + 链路本地 + IPv6 ULA）。
var internalProxyCIDRs = []string{
	"127.0.0.0/8",
	"10.0.0.0/8",
	"172.16.0.0/12",
	"192.168.0.0/16",
	"169.254.0.0/16",
	"::1/128",
	"fc00::/7",
	"fe80::/10",
}

// clientIPResolver 真实客户端 IP 解析器，与 @cncopy/shared 的 extractClientIp 语义一致。
type clientIPResolver struct {
	mode         string // auto | cloudflare | proxy | off
	trusted      []netip.Prefix
	cfTrusted    []netip.Prefix
	realIPHeader string
}

var defaultClientIPResolver = mustNewClientIPResolver("auto", nil, "")

func mustNewClientIPResolver(mode string, customCIDRs []string, realIPHeader string) *clientIPResolver {
	r, err := newClientIPResolver(mode, customCIDRs, realIPHeader)
	if err != nil {
		panic(err)
	}
	return r
}

// normalizeTrustProxyMode 归一化 TRUST_PROXY_MODE 环境变量值。
func normalizeTrustProxyMode(raw string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "auto":
		return "auto", nil
	case "cloudflare", "cf":
		return "cloudflare", nil
	case "proxy", "reverse-proxy":
		return "proxy", nil
	case "off", "none", "direct", "false", "0":
		return "off", nil
	default:
		return "", fmt.Errorf("invalid TRUST_PROXY_MODE %q: must be one of auto, cloudflare, proxy, off", raw)
	}
}

// parseCIDROrIP 解析单个 IP 或 CIDR 为 netip.Prefix（裸 IP 转为 /32 或 /128）。
func parseCIDROrIP(raw string) (netip.Prefix, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return netip.Prefix{}, fmt.Errorf("empty CIDR/IP")
	}
	if strings.Contains(s, "/") {
		p, err := netip.ParsePrefix(s)
		if err != nil {
			return netip.Prefix{}, fmt.Errorf("invalid CIDR %q: %w", s, err)
		}
		return p.Masked(), nil
	}
	addr, err := netip.ParseAddr(s)
	if err != nil {
		return netip.Prefix{}, fmt.Errorf("invalid IP %q: %w", s, err)
	}
	addr = addr.Unmap()
	return netip.PrefixFrom(addr, addr.BitLen()), nil
}

// newClientIPResolver 根据配置构造真实 IP 解析器。
func newClientIPResolver(mode string, customCIDRs []string, realIPHeader string) (*clientIPResolver, error) {
	normMode, err := normalizeTrustProxyMode(mode)
	if err != nil {
		return nil, err
	}

	var trusted []netip.Prefix
	var cfTrusted []netip.Prefix
	if normMode != "off" {
		for _, c := range internalProxyCIDRs {
			p, err := parseCIDROrIP(c)
			if err != nil {
				return nil, err
			}
			trusted = append(trusted, p)
		}
		if normMode == "auto" || normMode == "cloudflare" {
			for _, c := range cloudflareCIDRs {
				p, err := parseCIDROrIP(c)
				if err != nil {
					return nil, err
				}
				trusted = append(trusted, p)
				cfTrusted = append(cfTrusted, p)
			}
		}
		for _, c := range customCIDRs {
			c = strings.TrimSpace(c)
			if c == "" {
				continue
			}
			p, err := parseCIDROrIP(c)
			if err != nil {
				return nil, err
			}
			trusted = append(trusted, p)
		}
	}

	return &clientIPResolver{
		mode:         normMode,
		trusted:      trusted,
		cfTrusted:    cfTrusted,
		realIPHeader: strings.TrimSpace(realIPHeader),
	}, nil
}

// normalizeIPString 校验并归一化单个 IP 字符串（去引号/端口/方括号、解包 ::ffff:a.b.c.d）。
func normalizeIPString(raw string) (netip.Addr, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return netip.Addr{}, false
	}
	if len(s) >= 2 && s[0] == '"' && s[len(s)-1] == '"' {
		s = strings.TrimSpace(s[1 : len(s)-1])
		if s == "" {
			return netip.Addr{}, false
		}
	}

	// 处理 [ipv6]:port 或 ipv4:port
	if host, _, err := net.SplitHostPort(s); err == nil {
		s = host
	} else if strings.HasPrefix(s, "[") && strings.HasSuffix(s, "]") {
		s = s[1 : len(s)-1]
	}

	// 去除 IPv6 zone id（如 fe80::1%eth0）
	if idx := strings.IndexByte(s, '%'); idx >= 0 {
		s = s[:idx]
	}

	addr, err := netip.ParseAddr(s)
	if err != nil {
		return netip.Addr{}, false
	}
	return addr.Unmap(), true
}

func (res *clientIPResolver) containsTrusted(addr netip.Addr) bool {
	if res == nil || res.mode == "off" {
		return false
	}
	addr = addr.Unmap()
	for _, p := range res.trusted {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

// isTrustedProxy 判断对端地址（如 RemoteAddr）是否属于可信代理。
func (res *clientIPResolver) isTrustedProxy(remoteAddr string) bool {
	if res == nil || res.mode == "off" {
		return false
	}
	addr, ok := normalizeIPString(remoteAddr)
	if !ok {
		return false
	}
	return res.containsTrusted(addr)
}

func (res *clientIPResolver) containsCF(addr netip.Addr) bool {
	for _, p := range res.cfTrusted {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

// resolve 提取请求的真实客户端 IP：
// 仅当 RemoteAddr 为可信代理（回环/私网、Cloudflare 回源段、或自定义 TRUSTED_PROXY_CIDRS）时，
// 才读取代理头；否则直接返回归一化后的 RemoteAddr，防止公网直连伪造转发头。
func (res *clientIPResolver) resolve(r *http.Request) string {
	if res == nil {
		res = defaultClientIPResolver
	}

	remoteAddr, remoteOK := normalizeIPString(r.RemoteAddr)
	remoteFallback := r.RemoteAddr
	if remoteOK {
		remoteFallback = remoteAddr.String()
	} else if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		remoteFallback = host
	}

	if res.mode == "off" || !remoteOK || !res.containsTrusted(remoteAddr) {
		return remoteFallback
	}

	// 1. 自定义最高优先级真实 IP 请求头（如 REAL_IP_HEADER）
	if res.realIPHeader != "" {
		if ip, ok := normalizeIPString(r.Header.Get(res.realIPHeader)); ok {
			return ip.String()
		}
	}

	// 预先解析 X-Forwarded-For 供 auto 模式判定是否经过 Cloudflare 边缘及后续回退使用
	var xffIPs []netip.Addr
	if xffValues := r.Header.Values("X-Forwarded-For"); len(xffValues) > 0 {
		for _, v := range xffValues {
			for _, part := range strings.Split(v, ",") {
				if ip, ok := normalizeIPString(part); ok {
					xffIPs = append(xffIPs, ip)
				}
			}
		}
	}

	// 2. Cloudflare 代理 / Tunnel 场景优先读 CF-Connecting-IP / True-Client-IP
	// 安全约束：auto 模式下若远端非 CF 段且 XFF 存在但可信代理链中无 CF 跳数（说明是普通 Nginx 反代），
	// 则不信任客户端可伪造的 CF-Connecting-IP / True-Client-IP。
	allowCFHeaders := res.mode == "cloudflare"
	if res.mode == "auto" {
		if res.containsCF(remoteAddr) {
			allowCFHeaders = true
		} else if len(xffIPs) == 0 {
			// 无 XFF 且来自本地/私网（典型 cloudflared Tunnel 场景）
			allowCFHeaders = true
		} else {
			// 检查从右向左的可信代理链中是否存在 Cloudflare 边缘 IP（CF -> Nginx -> Gateway）
			for i := len(xffIPs) - 1; i >= 0; i-- {
				if !res.containsTrusted(xffIPs[i]) {
					break
				}
				if res.containsCF(xffIPs[i]) {
					allowCFHeaders = true
					break
				}
			}
		}
	}
	if allowCFHeaders {
		if ip, ok := normalizeIPString(r.Header.Get("CF-Connecting-IP")); ok {
			return ip.String()
		}
		if ip, ok := normalizeIPString(r.Header.Get("True-Client-IP")); ok {
			return ip.String()
		}
	}

	// 3. X-Forwarded-For：从右向左跳过可信代理，抵御客户端在左侧伪造 IP
	if len(xffIPs) > 0 {
		for i := len(xffIPs) - 1; i >= 0; i-- {
			if !res.containsTrusted(xffIPs[i]) {
				return xffIPs[i].String()
			}
		}
		// 全部为内网/可信代理时（如本地/内网联调），回退最左侧有效 IP
		return xffIPs[0].String()
	}

	// 4. 回退 X-Real-IP
	if ip, ok := normalizeIPString(r.Header.Get("X-Real-IP")); ok {
		return ip.String()
	}

	return remoteFallback
}

// clientIP 使用默认策略提取真实客户端 IP（向后兼容便捷函数）。
func clientIP(r *http.Request) string {
	return defaultClientIPResolver.resolve(r)
}

// isTrustedProxy 使用默认策略判断 RemoteAddr 是否为可信代理（向后兼容便捷函数）。
func isTrustedProxy(remoteAddr string) bool {
	return defaultClientIPResolver.isTrustedProxy(remoteAddr)
}

// (s *server) clientIP 使用服务端配置的真实 IP 解析器提取客户端 IP。
func (s *server) clientIP(r *http.Request) string {
	if s != nil && s.ipResolver != nil {
		return s.ipResolver.resolve(r)
	}
	return defaultClientIPResolver.resolve(r)
}
