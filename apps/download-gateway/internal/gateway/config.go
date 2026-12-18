package gateway

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// appSecretDomainPrefix 与 TS 侧 @cncopy/shared/app-secret 保持字节级一致。
const appSecretDomainPrefix = "cncopy:secret:v1:"

func deriveAppSecret(masterSecret, purpose string) string {
	mac := hmac.New(sha256.New, []byte(masterSecret))
	mac.Write([]byte(appSecretDomainPrefix + purpose))
	return hex.EncodeToString(mac.Sum(nil))
}

func readAppMasterSecret(getenv func(string) string) string {
	if direct := strings.TrimSpace(getenv("APP_SECRET")); direct != "" {
		return direct
	}
	filePath := strings.TrimSpace(getenv("APP_SECRET_FILE"))
	if filePath == "" {
		if runtimeDir := strings.TrimSpace(getenv("APP_RUNTIME_DIR")); runtimeDir != "" {
			filePath = filepath.Join(runtimeDir, ".app-secret")
		}
	}
	if filePath == "" {
		return ""
	}
	raw, err := os.ReadFile(filePath)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(string(raw))
}

// Config 汇总下载网关所需的全部配置(依据 V1_IMPLEMENTATION_PLAN.md §22 与 .env.example)。
type Config struct {
	OriginIdleTimeout       time.Duration // GATEWAY_ORIGIN_IDLE_TIMEOUT
	StrictIntegrity         bool          // GATEWAY_STRICT_INTEGRITY
	RetryProxies            []netip.Prefix
	Port                    int           // GATEWAY_PORT,默认 8080
	MgmtPort                int           // GATEWAY_MGMT_PORT,管理端口,默认 0=禁用(单端口模式)
	DatabaseURL             string        // GATEWAY_DATABASE_URL,必填(控制库,含票据扣减写入)
	TicketSigningSecret     string        // TICKET_SIGNING_SECRET,必填(须与 web/admin 一致)
	CacheRoot               string        // CACHE_ROOT,默认 /var/cache/release-gateway
	CacheMetaDB             string        // CACHE_META_DB,默认 <CacheRoot>/cache.db
	CachePolicyConfig       string        // CACHE_POLICY_CONFIG,可选(空=内置默认策略)
	UploadRoot              string        // UPLOAD_ROOT,手动上传资产根目录,默认 ./data/uploads
	TrustedGitHubHosts      []string      // TRUSTED_GITHUB_HOSTS,逗号分隔,有默认值
	NodeID                  string        // NODE_ID,网关节点标识(用于指标上报),默认 gw-01
	MetricsReportURL        string        // METRICS_REPORT_URL,Router API 地址(为空则不上报)
	NodeSelfReport          bool          // NODE_SELF_REPORT,同机直写心跳/指标(默认 true;跨机部署需关闭)
	PrewarmEnabled          bool          // CACHE_PREWARM_ENABLED,默认关闭
	NodeEndpoint            string        // NODE_ENDPOINT,本节点对外地址(同机直写时写入 gateway_nodes.endpoint)
	InternalToken           string        // INTERNAL_TOKEN,内部 API 鉴权密钥(为空则禁用内部 API)
	MaxConcurrentDownloads  int           // GATEWAY_MAX_CONCURRENT_DOWNLOADS,下载并发上限,默认 0=不限
	CPUHighThreshold        int           // GATEWAY_CPU_HIGH_THRESHOLD,CPU 高水位(百分比),默认 80
	CPULowThreshold         int           // GATEWAY_CPU_LOW_THRESHOLD,CPU 低水位(百分比),默认 60
	CPUThrottleRatio        float64       // GATEWAY_CPU_THROTTLE_RATIO,CPU 超阈值时下载并发降至该比例,默认 0.5
	EventQueueSize          int           // EVENT_QUEUE_SIZE,下载事件队列容量,默认 4096
	EventBatchSize          int           // EVENT_BATCH_SIZE,每批落库事件数,默认 512
	EventFlushInterval      time.Duration // EVENT_FLUSH_INTERVAL,事件 flush 间隔,默认 1s
	HitFlushInterval        time.Duration // HIT_FLUSH_INTERVAL,命中统计 flush 间隔,默认 15s
	HitMaxKeys              int           // HIT_MAX_KEYS,命中累加器键上限,默认 100000
	GeoIPDB                 string        // GEOIP_DB,GeoLite2-Country.mmdb 路径(可选,为空则禁用国家统计)
	GeoIPCityDB             string        // GEOIP_CITY_DB,GeoLite2-City.mmdb 路径(可选,为空则禁用城市统计)
	GeoIPASNDB              string        // GEOIP_ASN_DB,GeoLite2-ASN.mmdb 路径(可选,为空则禁用运营商统计)
	AllowLocalDownloadHosts bool          // GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS,默认 false;为 true 时 loopback/私有 IP/localhost 跳过 Download Host 校验(仅本地开发)
	TrustProxyMode          string        // TRUST_PROXY_MODE,代理信任模式(auto/cloudflare/proxy/off,默认 auto)
	TrustedProxyCIDRs       []string      // TRUSTED_PROXY_CIDRS,额外可信反代 IP/CIDR 列表(逗号分隔)
	RealIPHeader            string        // REAL_IP_HEADER,可选自定义最高优先级真实 IP 请求头名
}

const (
	defaultPort                   = 8080
	defaultCacheRoot              = "/var/cache/release-gateway"
	defaultUploadRoot             = "./data/uploads"
	defaultTrustedHosts           = "github.com,objects.githubusercontent.com,codeload.github.com,release-assets.githubusercontent.com"
	defaultNodeID                 = "gw-01"
	defaultNodeSelfReport         = true
	defaultCPUHighThreshold       = 80
	defaultCPULowThreshold        = 60
	defaultCPUThrottleRatio       = 0.5
	defaultMaxConcurrentDownloads = 0 // 0 = 不限
	defaultEventQueueSize         = 4096
	defaultEventBatchSize         = 512
	defaultEventFlushInterval     = time.Second
	defaultHitFlushInterval       = 15 * time.Second
	defaultHitMaxKeys             = 100000
)

// LoadConfig 从环境变量加载并校验配置;缺失或非法返回错误,由 main 打印后以非零码退出。
// getenv 可注入以便测试;传 nil 则使用 os.Getenv。
func LoadConfig(getenv func(string) string) (*Config, error) {
	if getenv == nil {
		getenv = os.Getenv
	}

	cfg := &Config{}

	// GATEWAY_PORT
	portStr := strings.TrimSpace(getenv("GATEWAY_PORT"))
	if portStr == "" {
		cfg.Port = defaultPort
	} else {
		p, err := strconv.Atoi(portStr)
		if err != nil || p < 1 || p > 65535 {
			return nil, fmt.Errorf("invalid GATEWAY_PORT %q: must be an integer in [1, 65535]", portStr)
		}
		cfg.Port = p
	}

	// GATEWAY_DATABASE_URL(必填;SQLite 文件路径,file:/裸路径)
	cfg.DatabaseURL = strings.TrimSpace(getenv("GATEWAY_DATABASE_URL"))
	if cfg.DatabaseURL == "" {
		return nil, fmt.Errorf("GATEWAY_DATABASE_URL is required (control DB, e.g. file:./data/cncopy.db)")
	}

	// TICKET_SIGNING_SECRET(必填;不 trim,避免与 web/admin 的字节级差异;未设时回退 APP_SECRET / 持久化密钥文件派生)
	cfg.TicketSigningSecret = getenv("TICKET_SIGNING_SECRET")
	if cfg.TicketSigningSecret == "" {
		if master := readAppMasterSecret(getenv); master != "" {
			cfg.TicketSigningSecret = deriveAppSecret(master, "ticket")
		}
	}
	if cfg.TicketSigningSecret == "" {
		return nil, fmt.Errorf("TICKET_SIGNING_SECRET (or APP_SECRET / APP_SECRET_FILE) is required (must match web/admin signing secret)")
	}

	// CACHE_ROOT
	cfg.CacheRoot = strings.TrimSpace(getenv("CACHE_ROOT"))
	if cfg.CacheRoot == "" {
		cfg.CacheRoot = defaultCacheRoot
	}

	// CACHE_META_DB(默认 <CacheRoot>/cache.db)
	cfg.CacheMetaDB = strings.TrimSpace(getenv("CACHE_META_DB"))
	if cfg.CacheMetaDB == "" {
		cfg.CacheMetaDB = filepath.Join(cfg.CacheRoot, "cache.db")
	}

	// UPLOAD_ROOT(可选,默认 ./data/uploads,与 GATEWAY_DATABASE_URL 同 cwd 基准)
	cfg.UploadRoot = strings.TrimSpace(getenv("UPLOAD_ROOT"))
	if cfg.UploadRoot == "" {
		cfg.UploadRoot = defaultUploadRoot
	}

	// CACHE_POLICY_CONFIG(可选)
	cfg.CachePolicyConfig = strings.TrimSpace(getenv("CACHE_POLICY_CONFIG"))

	// TRUSTED_GITHUB_HOSTS(逗号分隔,归一化小写,忽略空段)
	hostsRaw := strings.TrimSpace(getenv("TRUSTED_GITHUB_HOSTS"))
	if hostsRaw == "" {
		hostsRaw = defaultTrustedHosts
	}
	for _, h := range strings.Split(hostsRaw, ",") {
		h = strings.ToLower(strings.TrimSpace(h))
		if h == "" {
			continue
		}
		cfg.TrustedGitHubHosts = append(cfg.TrustedGitHubHosts, h)
	}
	if len(cfg.TrustedGitHubHosts) == 0 {
		return nil, fmt.Errorf("TRUSTED_GITHUB_HOSTS must contain at least one host")
	}

	// NODE_ID(可选,默认 gw-01)
	cfg.NodeID = strings.TrimSpace(getenv("NODE_ID"))
	if cfg.NodeID == "" {
		cfg.NodeID = defaultNodeID
	}

	// METRICS_REPORT_URL(可选,为空则不上报)
	cfg.MetricsReportURL = strings.TrimSpace(getenv("METRICS_REPORT_URL"))

	// NODE_SELF_REPORT(同机直写心跳/指标,默认 true)
	cfg.NodeSelfReport = defaultNodeSelfReport
	if s := strings.TrimSpace(getenv("NODE_SELF_REPORT")); s != "" {
		cfg.NodeSelfReport = parseBoolEnv(s)
	}

	if raw := strings.TrimSpace(getenv("GATEWAY_STRICT_INTEGRITY")); raw != "" {
		enabled, err := strconv.ParseBool(raw)
		if err != nil {
			return nil, fmt.Errorf("invalid GATEWAY_STRICT_INTEGRITY: %w", err)
		}
		cfg.StrictIntegrity = enabled
	}
	cfg.OriginIdleTimeout = 45 * time.Second
	if raw := strings.TrimSpace(getenv("GATEWAY_ORIGIN_IDLE_TIMEOUT")); raw != "" {
		duration, err := time.ParseDuration(raw)
		if err != nil || duration <= 0 {
			return nil, fmt.Errorf("invalid GATEWAY_ORIGIN_IDLE_TIMEOUT")
		}
		cfg.OriginIdleTimeout = duration
	}
	cfg.PrewarmEnabled = parseBoolEnv(getenv("CACHE_PREWARM_ENABLED"))
	cfg.NodeEndpoint = strings.TrimSpace(getenv("NODE_ENDPOINT"))

	// GATEWAY_INTERNAL_TOKEN / INTERNAL_TOKEN(可选,为空则内部 API 不可用;同步用于 Router 指标上报鉴权)
	cfg.InternalToken = strings.TrimSpace(getenv("GATEWAY_INTERNAL_TOKEN"))
	if cfg.InternalToken == "" {
		cfg.InternalToken = strings.TrimSpace(getenv("INTERNAL_TOKEN"))
	}

	// GATEWAY_MGMT_PORT(可选,默认 0=禁用管理端口,即单端口模式)
	mgmtPortStr := strings.TrimSpace(getenv("GATEWAY_MGMT_PORT"))
	if mgmtPortStr != "" {
		p, err := strconv.Atoi(mgmtPortStr)
		if err != nil || p < 1 || p > 65535 {
			return nil, fmt.Errorf("invalid GATEWAY_MGMT_PORT %q: must be an integer in [1, 65535]", mgmtPortStr)
		}
		cfg.MgmtPort = p
	}

	// GATEWAY_MAX_CONCURRENT_DOWNLOADS(可选,默认 0=不限)
	maxDownloadStr := strings.TrimSpace(getenv("GATEWAY_MAX_CONCURRENT_DOWNLOADS"))
	if maxDownloadStr != "" {
		v, err := strconv.Atoi(maxDownloadStr)
		if err != nil || v < 0 {
			return nil, fmt.Errorf("invalid GATEWAY_MAX_CONCURRENT_DOWNLOADS %q: must be a non-negative integer", maxDownloadStr)
		}
		cfg.MaxConcurrentDownloads = v
	} else {
		cfg.MaxConcurrentDownloads = defaultMaxConcurrentDownloads
	}

	// GATEWAY_CPU_HIGH_THRESHOLD(可选,默认 80,范围 1-100)
	cfg.CPUHighThreshold = defaultCPUHighThreshold
	if s := strings.TrimSpace(getenv("GATEWAY_CPU_HIGH_THRESHOLD")); s != "" {
		v, err := strconv.Atoi(s)
		if err != nil || v < 1 || v > 100 {
			return nil, fmt.Errorf("invalid GATEWAY_CPU_HIGH_THRESHOLD %q: must be an integer in [1, 100]", s)
		}
		cfg.CPUHighThreshold = v
	}

	// GATEWAY_CPU_LOW_THRESHOLD(可选,默认 60,范围 1-100)
	cfg.CPULowThreshold = defaultCPULowThreshold
	if s := strings.TrimSpace(getenv("GATEWAY_CPU_LOW_THRESHOLD")); s != "" {
		v, err := strconv.Atoi(s)
		if err != nil || v < 1 || v > 100 {
			return nil, fmt.Errorf("invalid GATEWAY_CPU_LOW_THRESHOLD %q: must be an integer in [1, 100]", s)
		}
		cfg.CPULowThreshold = v
	}

	// GATEWAY_CPU_THROTTLE_RATIO(可选,默认 0.5,范围 0.0-1.0)
	cfg.CPUThrottleRatio = defaultCPUThrottleRatio
	if s := strings.TrimSpace(getenv("GATEWAY_CPU_THROTTLE_RATIO")); s != "" {
		v, err := strconv.ParseFloat(s, 64)
		if err != nil || v < 0 || v > 1 {
			return nil, fmt.Errorf("invalid GATEWAY_CPU_THROTTLE_RATIO %q: must be a float in [0, 1]", s)
		}
		cfg.CPUThrottleRatio = v
	}

	// EVENT_QUEUE_SIZE(可选,默认 4096)
	cfg.EventQueueSize = defaultEventQueueSize
	if s := strings.TrimSpace(getenv("EVENT_QUEUE_SIZE")); s != "" {
		v, err := strconv.Atoi(s)
		if err != nil || v < 1 {
			return nil, fmt.Errorf("invalid EVENT_QUEUE_SIZE %q: must be a positive integer", s)
		}
		cfg.EventQueueSize = v
	}

	// EVENT_BATCH_SIZE(可选,默认 512)
	cfg.EventBatchSize = defaultEventBatchSize
	if s := strings.TrimSpace(getenv("EVENT_BATCH_SIZE")); s != "" {
		v, err := strconv.Atoi(s)
		if err != nil || v < 1 {
			return nil, fmt.Errorf("invalid EVENT_BATCH_SIZE %q: must be a positive integer", s)
		}
		cfg.EventBatchSize = v
	}

	// EVENT_FLUSH_INTERVAL(可选,默认 1s)
	cfg.EventFlushInterval = defaultEventFlushInterval
	if s := strings.TrimSpace(getenv("EVENT_FLUSH_INTERVAL")); s != "" {
		d, err := time.ParseDuration(s)
		if err != nil || d <= 0 {
			return nil, fmt.Errorf("invalid EVENT_FLUSH_INTERVAL %q: must be a positive duration (e.g. 1s)", s)
		}
		cfg.EventFlushInterval = d
	}

	// HIT_FLUSH_INTERVAL(可选,默认 15s)
	cfg.HitFlushInterval = defaultHitFlushInterval
	if s := strings.TrimSpace(getenv("HIT_FLUSH_INTERVAL")); s != "" {
		d, err := time.ParseDuration(s)
		if err != nil || d <= 0 {
			return nil, fmt.Errorf("invalid HIT_FLUSH_INTERVAL %q: must be a positive duration (e.g. 15s)", s)
		}
		cfg.HitFlushInterval = d
	}

	// HIT_MAX_KEYS(可选,默认 100000)
	cfg.HitMaxKeys = defaultHitMaxKeys
	if s := strings.TrimSpace(getenv("HIT_MAX_KEYS")); s != "" {
		v, err := strconv.Atoi(s)
		if err != nil || v < 1 {
			return nil, fmt.Errorf("invalid HIT_MAX_KEYS %q: must be a positive integer", s)
		}
		cfg.HitMaxKeys = v
	}

	// GEOIP_DB(可选,GeoLite2-Country.mmdb 路径;为空则禁用国家统计)
	cfg.GeoIPDB = strings.TrimSpace(getenv("GEOIP_DB"))

	// GEOIP_CITY_DB(可选,GeoLite2-City.mmdb 路径;为空则禁用城市统计)
	cfg.GeoIPCityDB = strings.TrimSpace(getenv("GEOIP_CITY_DB"))

	// GEOIP_ASN_DB(可选,GeoLite2-ASN.mmdb 路径;为空则禁用运营商统计)
	cfg.GeoIPASNDB = strings.TrimSpace(getenv("GEOIP_ASN_DB"))

	// GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS(可选,默认 false;仅本地开发用)
	// 为 true 时,loopback/私有 IP/localhost 的下载请求跳过 Download Host 校验,
	// 便于 `pnpm dev` + 本地 gateway 联调(生产请保持关闭)。
	cfg.AllowLocalDownloadHosts = parseBoolEnv(getenv("GATEWAY_ALLOW_LOCAL_DOWNLOAD_HOSTS"))

	// TRUST_PROXY_MODE(可选,默认 auto:支持回环/私网 + Cloudflare 回源 + CF-Connecting-IP/XFF)
	trustMode, err := normalizeTrustProxyMode(getenv("TRUST_PROXY_MODE"))
	if err != nil {
		return nil, err
	}
	cfg.TrustProxyMode = trustMode

	// 仅信任会覆盖下载请求编号的直接上游，不复用客户端 IP 信任列表。
	for _, part := range strings.Split(getenv("GATEWAY_RETRY_PROXY_CIDRS"), ",") {
		if strings.TrimSpace(part) == "" {
			continue
		}
		prefix, err := parseCIDROrIP(part)
		if err != nil {
			return nil, fmt.Errorf("invalid GATEWAY_RETRY_PROXY_CIDRS: %w", err)
		}
		cfg.RetryProxies = append(cfg.RetryProxies, prefix)
	}
	// TRUSTED_PROXY_CIDRS(可选,逗号分隔的额外可信反代 IP/CIDR)
	if rawCIDRs := strings.TrimSpace(getenv("TRUSTED_PROXY_CIDRS")); rawCIDRs != "" {
		for _, part := range strings.Split(rawCIDRs, ",") {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}
			if _, err := parseCIDROrIP(part); err != nil {
				return nil, fmt.Errorf("invalid TRUSTED_PROXY_CIDRS entry: %w", err)
			}
			cfg.TrustedProxyCIDRs = append(cfg.TrustedProxyCIDRs, part)
		}
	}

	// REAL_IP_HEADER(可选,自定义最高优先级真实 IP 请求头名)
	cfg.RealIPHeader = strings.TrimSpace(getenv("REAL_IP_HEADER"))

	// 交叉校验:高水位必须大于低水位
	if cfg.CPUHighThreshold <= cfg.CPULowThreshold {
		return nil, fmt.Errorf("GATEWAY_CPU_HIGH_THRESHOLD (%d) must be greater than GATEWAY_CPU_LOW_THRESHOLD (%d)", cfg.CPUHighThreshold, cfg.CPULowThreshold)
	}

	return cfg, nil
}

// isPostgresURL 判断是否为 PostgreSQL 连接串(仅用于明确拒绝;V1 只支持 SQLite)。
func isPostgresURL(raw string) bool {
	l := strings.ToLower(strings.TrimSpace(raw))
	return strings.HasPrefix(l, "postgres://") || strings.HasPrefix(l, "postgresql://")
}

// parseBoolEnv 解析布尔环境变量:1/true/yes/on(忽略大小写)为真,其余为假。
func parseBoolEnv(s string) bool {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}
