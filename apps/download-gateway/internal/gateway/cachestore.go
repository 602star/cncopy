package gateway

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/cncopy/download-gateway/internal/contract"

	_ "modernc.org/sqlite" // 纯 Go SQLite 驱动(CGO-free)
)

// CacheStore 节点本地缓存元数据 SQLite(cache.db)。可重建,不属于控制库 schema。
type CacheStore struct {
	db *sql.DB
}

// CacheObject 缓存元数据行。
type CacheObject struct {
	CacheKey       string
	Status         string // READY | STALE
	Path           string
	Size           int64
	Digest         *string
	ExpiresAt      time.Time
	LastAccessedAt *time.Time
	HitCount       int64
	CreatedAt      time.Time
}

const cacheSchema = `
CREATE TABLE IF NOT EXISTS cache_objects (
	cache_key        TEXT PRIMARY KEY,
	status           TEXT NOT NULL DEFAULT 'STALE',
	path             TEXT NOT NULL,
	size             INTEGER NOT NULL DEFAULT 0,
	digest           TEXT,
	expires_at       INTEGER NOT NULL,
	last_accessed_at INTEGER,
	hit_count        INTEGER NOT NULL DEFAULT 0,
	created_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cache_objects_expires_idx ON cache_objects(expires_at);
CREATE INDEX IF NOT EXISTS cache_objects_last_access_idx ON cache_objects(last_accessed_at);
`

// OpenCacheStore 打开(必要时创建)cache.db 并确保元数据表存在。
func OpenCacheStore(ctx context.Context, cacheMetaDB string) (*CacheStore, error) {
	if strings.TrimSpace(cacheMetaDB) == "" {
		return nil, errors.New("CACHE_META_DB is empty")
	}
	// 确保父目录存在(SQLite 不会自动创建不存在的目录)。
	if cacheMetaDB != ":memory:" {
		if err := os.MkdirAll(filepath.Dir(cacheMetaDB), 0o755); err != nil {
			return nil, err
		}
	}
	db, err := sql.Open("sqlite", cacheDSN(cacheMetaDB))
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1) // SQLite 单写者;元数据操作为短事务

	if _, err := db.ExecContext(ctx, cacheSchema); err != nil {
		db.Close()
		return nil, err
	}
	if err := db.PingContext(ctx); err != nil {
		db.Close()
		return nil, err
	}
	return &CacheStore{db: db}, nil
}

// cacheDSN 构造 cache.db 的 DSN:WAL + busy_timeout。
func cacheDSN(cacheMetaDB string) string {
	if cacheMetaDB == ":memory:" {
		return "file::memory:?cache=shared"
	}
	return cacheMetaDB + "?_busy_timeout=5000&_journal_mode=WAL"
}

func (c *CacheStore) Ping(ctx context.Context) error { return c.db.PingContext(ctx) }
func (c *CacheStore) Close() error                   { return c.db.Close() }

// scanner 抽象 *sql.Row 与 *sql.Rows 的 Scan。
type scanner interface {
	Scan(dest ...any) error
}

func scanCacheObject(sc scanner) (*CacheObject, error) {
	var o CacheObject
	var digest sql.NullString
	var lastAccess sql.NullInt64
	var expiresAt, createdAt int64
	if err := sc.Scan(&o.CacheKey, &o.Status, &o.Path, &o.Size, &digest, &expiresAt, &lastAccess, &o.HitCount, &createdAt); err != nil {
		return nil, err
	}
	o.Digest = nullStringPtr(digest)
	o.ExpiresAt = unixSeconds(expiresAt)
	o.LastAccessedAt = nullIntToTimePtr(lastAccess)
	o.CreatedAt = unixSeconds(createdAt)
	return &o, nil
}

// Get 返回缓存对象;不存在返回 ErrNotFound。
func (c *CacheStore) Get(ctx context.Context, cacheKey string) (*CacheObject, error) {
	const q = `SELECT cache_key, status, path, size, digest, expires_at, last_accessed_at, hit_count, created_at
FROM cache_objects WHERE cache_key = ? LIMIT 1`
	o, err := scanCacheObject(c.db.QueryRowContext(ctx, q, cacheKey))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return o, nil
}

// ListObjects 按 LRU 顺序(最久未用优先)返回全部对象。
// 未命中(last_accessed_at 为 NULL)的对象按 created_at 参与排序,避免「刚回源提交、
// 尚未命中」的新建对象因 NULL 被最先淘汰(§7.5 缓存非业务数据 / LRU 保护)。
func (c *CacheStore) ListObjects(ctx context.Context) ([]CacheObject, error) {
	const q = `SELECT cache_key, status, path, size, digest, expires_at, last_accessed_at, hit_count, created_at
FROM cache_objects ORDER BY COALESCE(last_accessed_at, created_at) ASC, expires_at ASC`
	rows, err := c.db.QueryContext(ctx, q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []CacheObject
	for rows.Next() {
		o, err := scanCacheObject(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *o)
	}
	return out, rows.Err()
}

// MarkReady 写入/覆盖 READY 状态(缓存提交成功后调用)。
func (c *CacheStore) MarkReady(ctx context.Context, cacheKey, path string, size int64, digest *string, expiresAt, createdAt time.Time) error {
	var digestArg any
	if digest != nil {
		digestArg = *digest
	}
	_, err := c.db.ExecContext(ctx, `
INSERT INTO cache_objects (cache_key, status, path, size, digest, expires_at, last_accessed_at, hit_count, created_at)
VALUES (?, ?, ?, ?, ?, ?, NULL, 0, ?)
ON CONFLICT(cache_key) DO UPDATE SET
  status=excluded.status, path=excluded.path, size=excluded.size, digest=excluded.digest,
  expires_at=excluded.expires_at, created_at=excluded.created_at`,
		cacheKey, contract.CacheStatusReady, path, size, digestArg, expiresAt.Unix(), createdAt.Unix())
	return err
}

// Invalidate 删除缓存元数据(文件缺失/损坏/淘汰时调用)。
func (c *CacheStore) Invalidate(ctx context.Context, cacheKey string) error {
	_, err := c.db.ExecContext(ctx, `DELETE FROM cache_objects WHERE cache_key = ?`, cacheKey)
	return err
}

// Touch 命中时更新 hit_count +1 与 last_accessed_at(异步 best-effort 调用)。
func (c *CacheStore) Touch(ctx context.Context, cacheKey string) error {
	_, err := c.db.ExecContext(ctx,
		`UPDATE cache_objects SET hit_count = hit_count + 1, last_accessed_at = ? WHERE cache_key = ?`,
		time.Now().Unix(), cacheKey)
	return err
}

// FlushHit 写回单条命中统计:hit_count 增量 + last_accessed_at 更新。
func (c *CacheStore) FlushHit(ctx context.Context, cacheKey string, delta int64) error {
	_, err := c.db.ExecContext(ctx,
		`UPDATE cache_objects SET hit_count = hit_count + ?, last_accessed_at = ? WHERE cache_key = ?`,
		delta, time.Now().Unix(), cacheKey)
	return err
}

// FlushHitsBatch 在单个 SQLite 事务中批量写回多条命中统计,避免逐键自动提交 fsync 瓶颈。
func (c *CacheStore) FlushHitsBatch(ctx context.Context, deltas map[string]int64) error {
	if len(deltas) == 0 {
		return nil
	}
	tx, err := c.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	stmt, err := tx.PrepareContext(ctx,
		`UPDATE cache_objects SET hit_count = hit_count + ?, last_accessed_at = ? WHERE cache_key = ?`)
	if err != nil {
		return err
	}
	defer stmt.Close()

	now := time.Now().Unix()
	for key, delta := range deltas {
		if _, err := stmt.ExecContext(ctx, delta, now, key); err != nil {
			return err
		}
	}
	return tx.Commit()
}
