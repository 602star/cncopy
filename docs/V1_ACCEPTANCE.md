# V1 发布验收清单

> 对照 `V1_IMPLEMENTATION_PLAN.md` §0.3 成功标准与 §25.6 发布验收。
> 状态:`✅ 已实现并本地验证` / `⏳ 待 M7 Go Gateway(需 Go 工具链)` / `📝 文档/运维项`。

## 0.3 V1 成功标准

| # | 标准 | 状态 |
|---|---|---|
| 1 | 多域名由同一套 Site Engine 服务 | ✅ M4 |
| 2 | Host 稳定解析到正确 site_id,无默认回退 | ✅ M2/M4(单测 + verify:m4) |
| 3 | GitHub 同步只同步元数据,不预下载二进制 | ✅ M3(单测断言不请求 releases/download) |
| 4 | GitHub / 人工网盘 / 兑换码高速直链三渠道 | ✅ GitHub/PAN 302(M5)+高速直链(M7) |
| 5 | MISS 边回源、边发送、边写 partial、边算 digest | ✅ M7 |
| 6 | 完整性通过后才 READY | ✅ M7 |
| 7 | 同 cache key 并发 MISS 只有一个 owner fetch | ✅ M7 |
| 8 | 兑换码次数创建 Ticket 时事务扣减 | ✅ M6(verify:m6 并发验收) |
| 9 | 删除 Download Cache 后可重建 | ✅ M7 |
| 10 | SEO/AI Search、统计、广告、日志、监控为站点模板基础能力 | ✅ SEO(M8)+广告/统计(M9)+结构化日志(M1);监控告警 📝 |
| 11 | 敏感路径不入搜索索引 | ✅ M8(robots.txt disallow + noindex 头) |
| 12 | 项目配置/内容/兑换码/统计跨租户隔离 | ✅ M2/M4/M5/M6/M9(多组跨租户单测/验收) |

## 25.6 发布验收

### Tenant
- ✅ Site A/B 数据隔离(host 解析 + project_id 作用域)
- ✅ Ticket 不可跨 Site(M6 事务校验 code.site_id)
- ✅ Unknown Host 拒绝(M2/M4)

### GitHub
- ✅ Sync 不下载 binary(M3)
- ✅ 新 Release 入库(M3 upsert)
- ✅ removal 二次确认(M3 SUSPECTED_REMOVED→REMOVED)
- ✅ conditional sync(M3 ETag/Last-Modified)

### Redeem
- ✅ 并发不超发(M6)
- ✅ expired/disabled/wrong scope(M6)
- ✅ Range 不重复扣码(扣码仅在创建 Ticket 事务)

### Download
- ✅ MISS 首字节实时 / partial+atomic READY / HIT 不访问 GitHub / HIT 206 /
  MISS 非零 Range 不污染 cache / singleflight / waiter timeout / digest fail /
  删 cache 重建 / disconnect policy —— M7 Go Gateway 已实现(§22.15 逐条验收)

### Distribution
- ✅ GitHub/Pan 302(M5)
- ✅ Direct Ticket(M7)
- ✅ open redirect 拒绝(M5/M9 `isSafeHttpUrl`)

### SEO
- ✅ canonical / sitemap / schema(M4/M8)
- ✅ sensitive URL noindex(M8)
- ✅ alias 301(M2/M4)

### Analytics/Ads
- ✅ GitHub/Pan/redeem 三渠道事件(M5/M9)
- ✅ cache/client/origin bytes(M7 download session)
- ✅ analytics/ad outage 不阻断(best-effort + try/catch)
- ✅ viewable(IntersectionObserver,≥50% 可见 + ≥1s 持续,M11)

### Recovery
- ✅ DB backup/restore(M11:`backup.sh`/`restore.sh` + `verify:backup` 演练)
- ✅ 删除 cache / SQLite 后恢复(M7)
- ✅ orphan partial 清理(M7 维护循环)
