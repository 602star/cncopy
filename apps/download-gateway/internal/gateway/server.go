package gateway

import (
	"database/sql"
	"net/http"
	"sync"
	"sync/atomic"
)

// server 聚合下载网关的依赖,便于 handler 访问。
type server struct {
	attempts    sync.WaitGroup // 下载处理器退出后，等待异步状态写完再关闭控制库。
	disk        diskBudget
	cfg         *Config
	repo        Repo
	cache       *CacheStore
	policy      *cachePolicy
	flight      *fetchCoordinator
	httpClient  *http.Client
	metrics     *metrics
	events      atomic.Pointer[eventWriter]
	hits        *hitTracker
	controlDB   *sql.DB           // 控制库读写连接(best-effort digest 回写;复用 eventDB 连接)
	ticketDB    *sql.DB           // 控制库专用写连接(ticket 请求额度原子扣减)
	draining    atomic.Int32      // 0=正常, 1=排水(新请求拒绝)
	healthCache *healthCache      // 健康检查缓存(后台定期刷新)
	limiter     *downloadLimiter  // 下载并发限流器
	cpuMon      *cpuMonitor       // CPU 自适应监控
	proc        *procSampler      // 本进程资源占用采样(观测用,不参与限流决策)
	geoip       *geoIPResolver    // 可选 GeoIP 解析器(nil=禁用国家统计)
	ipResolver  *clientIPResolver // 真实客户端 IP 解析器(nil 时回退默认策略)
}
