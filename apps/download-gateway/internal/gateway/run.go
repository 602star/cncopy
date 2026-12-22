package gateway

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"sync"
	"syscall"
	"time"
)

func Run() {
	slog.SetDefault(newLogger())

	cfg, err := LoadConfig(os.Getenv)
	if err != nil {
		slog.Error("config_error", "error", err.Error())
		os.Exit(1)
	}

	// 日志只记录 DB scheme,绝不记录完整连接串(可能含凭据)。
	slog.Info("config_loaded",
		"port", cfg.Port,
		"mgmt_port", cfg.MgmtPort,
		"database_backend", "sqlite",
		"cache_root", cfg.CacheRoot,
		"cache_meta_db", cfg.CacheMetaDB,
		"trusted_github_hosts", cfg.TrustedGitHubHosts,
		"max_concurrent_downloads", cfg.MaxConcurrentDownloads,
		"cpu_high_threshold", cfg.CPUHighThreshold,
		"cpu_low_threshold", cfg.CPULowThreshold,
		"trust_proxy_mode", cfg.TrustProxyMode,
		"trusted_proxy_cidrs", cfg.TrustedProxyCIDRs,
		"real_ip_header", cfg.RealIPHeader,
	)

	repo, err := OpenRepo(context.Background(), cfg.DatabaseURL)
	if err != nil {
		slog.Error("repo_open_error", "error", err.Error())
		os.Exit(1)
	}
	defer repo.Close()

	cache, err := OpenCacheStore(context.Background(), cfg.CacheMetaDB)
	if err != nil {
		slog.Error("cache_open_error", "error", err.Error())
		os.Exit(1)
	}
	defer cache.Close()

	// 统计使用独立持久队列，启动时从上次未确认的事件继续写入。
	eventMetrics := &metrics{}
	// Ticket 请求额度专用写连接(§8.4:同一 Ticket 短窗口内允许有限次 Range/重试,
	// 每次请求原子扣减 max_requests,扣尽则标记 consumed)。独立于 eventDB 的连接,
	// 避免与 eventWriter 的单写者串行化;打开失败时终止启动，防止绕过额度。
	var ticketDB *sql.DB
	if controlDB, err := openSQLiteEventDB(cfg.DatabaseURL); err != nil {
		slog.Error("ticket_db_open_error", "error", err.Error())
		os.Exit(1)
	} else {
		ticketDB = controlDB
		defer ticketDB.Close()
	}

	eventDB, err := openEventDB(cfg.DatabaseURL)
	if err != nil {
		slog.Warn("event_connection_fallback", "error", err)
		eventDB = ticketDB
	} else {
		defer eventDB.Close()
	}
	ipResolver, err := newClientIPResolver(cfg.TrustProxyMode, cfg.TrustedProxyCIDRs, cfg.RealIPHeader)
	if err != nil {
		slog.Error("client_ip_resolver_error", "error", err.Error())
		os.Exit(1)
	}

	gw := &server{
		cfg:        cfg,
		repo:       repo,
		cache:      cache,
		policy:     defaultCachePolicy(),
		flight:     newFetchCoordinator(),
		httpClient: newOriginClient(),
		metrics:    eventMetrics,
		controlDB:  eventDB,
		ticketDB:   ticketDB,
		ipResolver: ipResolver,
	}

	path, _ := sqlitePath(cfg.DatabaseURL)
	stopEvents := gw.startEvents(path+".gateway-"+hashIP(cfg.NodeID)[:16]+".db", 30*time.Second)
	defer stopEvents()
	// 可选 GeoIP(国家/城市/运营商统计):对应 mmdb 未配置或加载失败时降级,不影响下载。
	gw.geoip = newGeoIPResolver(cfg.GeoIPDB, cfg.GeoIPCityDB, cfg.GeoIPASNDB)
	if gw.geoip != nil {
		defer gw.geoip.Close()
		slog.Info("geoip_enabled", "country", cfg.GeoIPDB, "city", cfg.GeoIPCityDB, "asn", cfg.GeoIPASNDB)
	}

	// 命中统计内存化:进程内累加,定时批量写回 cache.db(避免每 HIT 一次写库)。
	gw.hits = newHitTracker(cache, cfg.HitFlushInterval, cfg.HitMaxKeys, eventMetrics)
	defer gw.hits.Close()

	// 健康检查缓存:后台定期刷新,避免每个 /readyz 请求都做 I/O。
	gw.healthCache = newHealthCache(gw)
	defer gw.healthCache.stop()

	// 下载连接限流器:控制并发下载数,保护管理通道。
	gw.limiter = newDownloadLimiter(cfg.MaxConcurrentDownloads)
	if cfg.MaxConcurrentDownloads > 0 {
		slog.Info("download_limiter_enabled", "max_concurrent", cfg.MaxConcurrentDownloads)
	}

	// CPU 自适应监控:CPU 高负载时自动缩减下载并发。
	gw.cpuMon = newCPUMonitor(cfg, gw.limiter)
	if gw.cpuMon != nil {
		gw.cpuMon.start()
		defer gw.cpuMon.stop()
	}

	// 运行时资源占用采样(CPU / 内存 / goroutine):纯观测,不参与限流决策,
	// 供 /metrics(Prometheus)与同机直写(admin 节点列表)使用。
	gw.proc = newProcSampler()
	gw.proc.start()
	defer gw.proc.stop()

	mainCtx, stopMaintenance := context.WithCancel(context.Background())
	var bgWG sync.WaitGroup
	defer func() {
		stopMaintenance()
		bgWG.Wait()
	}()

	bgWG.Add(1)
	go func() {
		defer bgWG.Done()
		gw.maintenanceLoop(mainCtx)
	}()

	// 指标上报(可选,仅当 METRICS_REPORT_URL 配置时启动)。
	// 使用独立 HTTP Client(不复用禁止私网 IP 的 originClient),支持上报至 localhost / Docker 内网。
	if cfg.MetricsReportURL != "" {
		reportClient := &http.Client{Timeout: 10 * time.Second}
		reporter := NewMetricsReporter(cfg.NodeID, cfg.MetricsReportURL, gw.metrics, reportClient, cfg.CacheRoot, gw.proc, cfg.InternalToken)
		reporter.ready = gw.routingReady
		reporter.endpoint = cfg.NodeEndpoint
		bgWG.Add(1)
		go func() {
			defer bgWG.Done()
			reporter.Run(mainCtx)
		}()
	}

	// 同机直写心跳/指标(默认开启;跨机部署通过 NODE_SELF_REPORT=false 关闭)。
	// 复用 ticketDB 读写连接,使同机 gateway 稳定出现在 admin 节点列表。
	if cfg.NodeSelfReport {
		selfReporter := NewSelfReporter(cfg.NodeID, cfg.NodeEndpoint, gw.controlDB, gw.metrics, cfg.CacheRoot, gw.proc)
		selfReporter.ready = gw.routingReady
		bgWG.Add(1)
		go func() {
			defer bgWG.Done()
			selfReporter.Run(mainCtx)
		}()
	}

	// 优雅退出:SIGINT / SIGTERM 触发 drain。
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)

	if cfg.MgmtPort > 0 {
		// 双端口模式:下载端口 + 管理端口分离
		downloadSrv := &http.Server{
			Addr:              ":" + strconv.Itoa(cfg.Port),
			Handler:           newDownloadHandler(gw),
			ReadHeaderTimeout: 5 * time.Second,
			IdleTimeout:       60 * time.Second,
		}
		mgmtSrv := &http.Server{
			Addr:              ":" + strconv.Itoa(cfg.MgmtPort),
			Handler:           newMgmtHandler(gw),
			ReadHeaderTimeout: 2 * time.Second,
			WriteTimeout:      30 * time.Second,
			IdleTimeout:       30 * time.Second,
		}

		// 错误通道:任一 Server 启动失败时立即退出,避免挂死。
		serveErr := make(chan error, 2)

		go func() {
			slog.Info("gateway_download_server_started", "port", cfg.Port)
			if err := downloadSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				serveErr <- err
			}
		}()
		go func() {
			slog.Info("gateway_mgmt_server_started", "port", cfg.MgmtPort)
			if err := mgmtSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
				serveErr <- err
			}
		}()

		// 等待信号或启动错误
		startupFailed := false
		select {
		case sig := <-sigCh:
			slog.Info("shutdown_signal", "signal", sig.String())
		case err := <-serveErr:
			startupFailed = true
			slog.Error("server_startup_failed", "error", err.Error())
		}

		// 并行优雅关闭两个端口（各自独立超时上下文）
		var shutWG sync.WaitGroup
		shutWG.Add(2)
		go func() {
			defer shutWG.Done()
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			if err := downloadSrv.Shutdown(ctx); err != nil {
				slog.Error("download_shutdown_error", "error", err.Error())
			} else {
				gw.attempts.Wait()
			}
		}()
		go func() {
			defer shutWG.Done()
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			if err := mgmtSrv.Shutdown(ctx); err != nil {
				slog.Error("mgmt_shutdown_error", "error", err.Error())
			}
		}()
		shutWG.Wait()
		stopMaintenance()
		bgWG.Wait()
		if startupFailed {
			os.Exit(1)
		}
	} else {
		// 单端口模式(向后兼容)
		srv := &http.Server{
			Addr:              ":" + strconv.Itoa(cfg.Port),
			Handler:           newHandler(gw),
			ReadHeaderTimeout: 5 * time.Second,
			IdleTimeout:       60 * time.Second,
		}

		// ListenAndServe 在关闭监听端口后立即返回，需要等活跃请求和异步结算退出。
		shutdownDone := make(chan struct{})
		go func() {
			defer close(shutdownDone)
			sig := <-sigCh
			slog.Info("shutdown_signal", "signal", sig.String())

			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			if err := srv.Shutdown(ctx); err != nil {
				slog.Error("shutdown_error", "error", err.Error())
			} else {
				gw.attempts.Wait()
			}
			stopMaintenance()
		}()

		slog.Info("gateway_started", "port", cfg.Port)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("server_error", "error", err.Error())
			os.Exit(1)
		}
		<-shutdownDone
	}
}
