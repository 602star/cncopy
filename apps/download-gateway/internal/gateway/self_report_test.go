package gateway

import (
	"context"
	"database/sql"
	"testing"
	"time"
)

// seedNodeDB 建一个含 gateway_nodes / gateway_metrics 表的 throwaway 库,返回 *sql.DB。
func seedNodeDB(t *testing.T) *sql.DB {
	t.Helper()
	dir := t.TempDir()
	path := dir + "/node.db"

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatalf("open seed db: %v", err)
	}
	t.Cleanup(func() { db.Close() })

	_, err = db.Exec(`
CREATE TABLE gateway_nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT 'default',
  max_bandwidth_mbps REAL NOT NULL DEFAULT 1000,
  weight INTEGER NOT NULL DEFAULT 5,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_heartbeat_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE gateway_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  node_id TEXT NOT NULL,
  bytes_sent INTEGER NOT NULL DEFAULT 0,
  bytes_origin INTEGER NOT NULL DEFAULT 0,
  active_connections INTEGER NOT NULL DEFAULT 0,
  cache_hit_ratio REAL NOT NULL DEFAULT 0,
  bandwidth_usage REAL,
  disk_usage REAL,
  cpu_percent REAL,
  memory_bytes INTEGER,
  healthy INTEGER NOT NULL DEFAULT 1,
  reported_at INTEGER NOT NULL
);
`)
	if err != nil {
		t.Fatalf("create schema: %v", err)
	}
	return db
}

func TestSelfReporterUpsertsNodeAndWritesMetrics(t *testing.T) {
	db := seedNodeDB(t)
	ctx := context.Background()

	m := &metrics{}
	m.cacheHitTotal.Store(7)
	m.cacheMissTotal.Store(3) // 命中率 0.7
	m.clientBytes.Store(1024)
	m.originBytes.Store(256)
	m.activeDownloads.Store(2)

	// 采样器返回可控值,用于断言 cpu_percent / memory_bytes 真正写入。
	proc := newProcSamplerWith(fakePlatformProcSampler{raw: platformProcSample{
		CPUSeconds: 3.5,
		CPUPercent: 12.5,
		RSSBytes:   48 * 1024 * 1024,
		RSSOK:      true,
	}}, time.Minute)
	proc.sample()

	r := NewSelfReporter("gw-local", "127.0.0.1", db, m, t.TempDir(), proc)
	r.Report(ctx)

	// 节点 upsert 成功
	var nodeID, name, endpoint string
	var heartbeat int64
	if err := db.QueryRow(`SELECT node_id, name, endpoint, last_heartbeat_at FROM gateway_nodes LIMIT 1`).
		Scan(&nodeID, &name, &endpoint, &heartbeat); err != nil {
		t.Fatalf("query node: %v", err)
	}
	if nodeID != "gw-local" || name != "gw-local" || endpoint != "127.0.0.1" {
		t.Errorf("node = (%q, %q, %q), want (gw-local, gw-local, 127.0.0.1)", nodeID, name, endpoint)
	}
	if heartbeat <= 0 {
		t.Errorf("last_heartbeat_at = %d, want > 0 (Unix 秒)", heartbeat)
	}

	// 指标写入成功,命中率 0.7
	var cacheHit float64
	var bytesSent int64
	var cpuPercent sql.NullFloat64
	var memoryBytes sql.NullInt64
	if err := db.QueryRow(`SELECT cache_hit_ratio, bytes_sent, cpu_percent, memory_bytes FROM gateway_metrics LIMIT 1`).
		Scan(&cacheHit, &bytesSent, &cpuPercent, &memoryBytes); err != nil {
		t.Fatalf("query metrics: %v", err)
	}
	if cacheHit < 0.69 || cacheHit > 0.71 {
		t.Errorf("cache_hit_ratio = %f, want ~0.7", cacheHit)
	}
	if bytesSent != 1024 {
		t.Errorf("bytes_sent = %d, want 1024", bytesSent)
	}
	if !cpuPercent.Valid || cpuPercent.Float64 != 12.5 {
		t.Errorf("cpu_percent = %+v, want 12.5", cpuPercent)
	}
	if !memoryBytes.Valid || memoryBytes.Int64 != 48*1024*1024 {
		t.Errorf("memory_bytes = %+v, want %d", memoryBytes, 48*1024*1024)
	}

	// 再次上报应仍只有 1 行 node(upsert 而非重复插入)
	m.clientBytes.Store(2048)
	time.Sleep(1100 * time.Millisecond) // 保证心跳时间戳推进,验证 upsert 更新
	r.Report(ctx)

	var nodeCount int
	if err := db.QueryRow(`SELECT COUNT(*) FROM gateway_nodes`).Scan(&nodeCount); err != nil {
		t.Fatalf("count nodes: %v", err)
	}
	if nodeCount != 1 {
		t.Errorf("node count = %d, want 1 (upsert should not duplicate)", nodeCount)
	}
}

func TestSelfReporterNilDBIsNoop(t *testing.T) {
	r := NewSelfReporter("gw-x", "", nil, &metrics{}, t.TempDir(), nil)
	// 不应 panic,不应有任何副作用。
	r.Report(context.Background())
}

// TestSelfReporterWritesNullWhenUnavailable 平台不支持 RSS / 首采未完成时,
// cpu_percent 与 memory_bytes 必须写 NULL,而不是用 0 冒充。
func TestSelfReporterWritesNullWhenUnavailable(t *testing.T) {
	db := seedNodeDB(t)
	proc := newProcSamplerWith(fakePlatformProcSampler{raw: platformProcSample{CPUSeconds: -1, CPUPercent: -1}}, time.Minute)
	proc.sample()

	r := NewSelfReporter("gw-null", "127.0.0.1", db, &metrics{}, t.TempDir(), proc)
	r.Report(context.Background())

	var cpuPercent sql.NullFloat64
	var memoryBytes sql.NullInt64
	if err := db.QueryRow(`SELECT cpu_percent, memory_bytes FROM gateway_metrics LIMIT 1`).
		Scan(&cpuPercent, &memoryBytes); err != nil {
		t.Fatalf("query metrics: %v", err)
	}
	if cpuPercent.Valid {
		t.Errorf("cpu_percent = %+v, want NULL", cpuPercent)
	}
	if memoryBytes.Valid {
		t.Errorf("memory_bytes = %+v, want NULL", memoryBytes)
	}
}

func TestSelfReporterHealthAndDrain(t *testing.T) {
	db := seedNodeDB(t)
	s := &server{healthCache: &healthCache{}}
	r := NewSelfReporter("test", "", db, &metrics{}, t.TempDir(), nil)
	r.ready = s.routingReady
	report := func(ready bool, want int) {
		t.Helper()
		s.healthCache.status.Store(&healthStatus{OK: ready})
		r.Report(context.Background())
		var healthy int
		if err := db.QueryRow("SELECT healthy FROM gateway_metrics ORDER BY id DESC LIMIT 1").Scan(&healthy); err != nil || healthy != want {
			t.Fatalf("healthy=%d want %d: %v", healthy, want, err)
		}
	}
	report(true, 1)
	if _, err := db.Exec("UPDATE gateway_nodes SET endpoint='gw:3458'"); err != nil {
		t.Fatal(err)
	}
	report(false, 0)
	report(true, 1)
	s.draining.Store(1)
	report(true, 0)
	var endpoint string
	if err := db.QueryRow("SELECT endpoint FROM gateway_nodes").Scan(&endpoint); err != nil || endpoint != "gw:3458" {
		t.Fatalf("endpoint=%s: %v", endpoint, err)
	}
}
