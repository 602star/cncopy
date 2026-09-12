# 监控/告警模板(D8)

下载网关暴露 `/metrics`(Prometheus 文本格式)与 `/healthz` `/readyz`。

## 快速部署

```bash
# 在仓库根目录启动监控栈
docker compose -f deploy/monitoring/docker-compose.monitoring.yml --profile monitoring up -d

# 或与 core/download 一起启动
cd deploy/docker-compose
docker compose --profile core --profile monitoring up -d
```

启动后访问:
- **Prometheus**: http://localhost:9090
- **Grafana**: http://localhost:3002 (默认 admin/admin)
- **Blackbox Exporter**: http://localhost:9115

## 指标

| 指标 | 类型 | 含义 |
|---|---|---|
| `cache_hit_total` / `cache_miss_total` | counter | 缓存命中/未命中次数 |
| `cache_hit_bytes` / `origin_bytes` / `client_bytes` | counter | 缓存/回源/下发字节 |
| `upstream_errors` / `digest_errors` | counter | 回源错误 / digest 校验失败 |
| `active_downloads` / `active_origin_fetches` | gauge | 当前下载 / 回源并发 |
| `cache_disk_ratio` | gauge | 缓存盘使用比例(0-1,-1 未知) |
| `partial_count` / `singleflight_waiters` | gauge | partial 文件数 / singleflight 等待数 |
| `process_cpu_percent` | gauge | 进程 CPU 占用率 0-100(-1 未知) |
| `process_cpu_seconds_total` | counter | 进程累计 CPU 时间(秒) |
| `process_resident_memory_bytes` | gauge | 进程常驻内存 RSS(平台不支持时不输出) |
| `process_resident_memory_supported` | gauge | 1=RSS 采样可用,0=平台不支持 |
| `process_start_time_seconds` / `process_uptime_seconds` | gauge | 进程启动时间 / 运行时长 |
| `go_goroutines` | gauge | 当前 goroutine 数 |
| `go_memstats_heap_alloc_bytes` / `go_memstats_sys_bytes` | gauge | Go 堆占用 / 运行时向 OS 申请总量 |
| `download_concurrency_limit` / `download_concurrency_in_use` | gauge | 下载并发上限(-1 不限)/ 已占用槽位 |
| `cpu_throttled` | gauge | 1=CPU 自适应降级中 |

## 告警

`alerts.yml` 覆盖:`GatewayDown`(网关不可用)、`GatewayReadyzFailing`(readyz 依赖失败)、
`CacheDiskHigh`(缓存盘 >90%)、`DigestErrors`、`UpstreamErrors`、`SelfReportFailing` /
`SelfReportMetricsFailing`(同机直写异常),以及运行时占用类:
`GatewayProcessCPUHigh`(进程 CPU >85% 持续 10 分钟)、`GatewayCPUThrottledLong`
(CPU 自适应降级持续 30 分钟)、`GatewayProcessMemoryHigh`(进程 RSS >1GiB 持续 15 分钟)。

## Grafana 仪表盘

| 仪表盘 | 描述 |
|---|---|
| Gateway Overview | 网关状态、请求速率、缓存命中率、磁盘水位、活跃连接、带宽、错误率、进程 CPU/内存与自适应状态 |
| Business Overview | 业务总览：网关状态 + 缓存命中率 + 磁盘水位 + 请求速率 + 带宽 + 错误率 |

## 手动接入

1. 替换 `prometheus.yml` 中的 `gateway:8080` / 标签后并入 Prometheus 配置。
2. `GatewayReadyzFailing` 依赖 [blackbox_exporter](https://github.com/prometheus/blackbox_exporter)
   (`module http_2xx`);未部署时可删除 `gateway-readyz` job 与对应告警。
3. 将 `alerts.yml` 通过 `rule_files` 加载,并把告警路由到 Alertmanager。
4. 阈值按实际水位/流量在部署环境调整;此处为起点模板,不绑定托管平台。
