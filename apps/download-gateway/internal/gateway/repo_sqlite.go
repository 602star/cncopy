package gateway

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"strings"

	"github.com/cncopy/download-gateway/internal/contract"
	"github.com/cncopy/download-gateway/internal/repo"

	_ "modernc.org/sqlite" // 纯 Go SQLite 驱动(CGO-free)
)

// sqliteRepo 以只读连接访问控制库(SQLite)。
type sqliteRepo struct {
	db *sql.DB
}

func openSQLiteRepo(ctx context.Context, databaseURL string) (Repo, error) {
	path, err := sqlitePath(databaseURL)
	if err != nil {
		return nil, err
	}
	if path == "" {
		return nil, errors.New("GATEWAY_DATABASE_URL sqlite path is empty")
	}

	// plain 文件名 + ?query 形式(非 file: URI,避免 Windows 路径解析歧义)。
	// DSN 构造统一到 internal/repo.BuildDSN；busy_timeout 避免与 web/admin 写进程的短暂锁竞争。
	dsn := repo.BuildDSN(path, repo.ModeReadOnly)

	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(repo.MaxOpenConnsReadOnly)

	if err := db.PingContext(ctx); err != nil {
		db.Close()
		return nil, err
	}
	return &sqliteRepo{db: db}, nil
}

// sqlitePath 去掉 file: 前缀,得到真实 SQLite 文件路径(相对/绝对/:memory:)。
// 默认拒绝 UNC 远程路径(\\ 或 // 前缀):SQLite 单文件须同机部署,跨机网络共享
// 会破坏锁语义(§16.1)。ALLOW_REMOTE_SQLITE=1 可显式放行。
func sqlitePath(databaseURL string) (string, error) {
	path := strings.TrimPrefix(strings.TrimSpace(databaseURL), "file:")
	if isUncPath(path) && !allowRemoteSQLite() {
		return "", errors.New("UNC/remote SQLite path is not supported (SQLite 单文件须同机部署); 如确需放行请设置 ALLOW_REMOTE_SQLITE=1")
	}
	return path, nil
}

// isUncPath 判断是否为 Windows UNC / 网络共享路径。
func isUncPath(path string) bool {
	return strings.HasPrefix(path, `\\`) || strings.HasPrefix(path, "//")
}

// allowRemoteSQLite 是否显式放行远程 SQLite 路径。
func allowRemoteSQLite() bool {
	return strings.TrimSpace(os.Getenv("ALLOW_REMOTE_SQLITE")) == "1"
}

func (r *sqliteRepo) Ping(ctx context.Context) error { return r.db.PingContext(ctx) }
func (r *sqliteRepo) Close() error                   { return r.db.Close() }

func (r *sqliteRepo) FindTicketByTokenHash(ctx context.Context, tokenHash string) (*Ticket, error) {
	const q = `SELECT id, token_hash, code_id, site_id, asset_id, expires_at, consumed_at, max_requests, status
FROM download_tickets WHERE token_hash = ? LIMIT 1`
	row := r.db.QueryRowContext(ctx, q, tokenHash)
	var t Ticket
	var codeID sql.NullInt64
	var expiresAt int64
	var consumed sql.NullInt64
	if err := row.Scan(&t.ID, &t.TokenHash, &codeID, &t.SiteID, &t.AssetID, &expiresAt, &consumed, &t.MaxRequests, &t.Status); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	t.CodeID = codeID.Int64 // NULL → 0（免费高速直链票据无关联兑换码）
	t.ExpiresAt = unixSeconds(expiresAt)
	t.ConsumedAt = nullIntToTimePtr(consumed)
	return &t, nil
}

func (r *sqliteRepo) FindAssetByID(ctx context.Context, assetID int64) (*Asset, error) {
	const q = `SELECT ra.id, ra.release_id, ra.project_id, ra.github_asset_id, ra.name, ra.size, ra.content_type, ra.digest, ra.browser_download_url
FROM release_assets ra
JOIN releases rel ON rel.id = ra.release_id
WHERE ra.id = ? AND ra.withdrawn=0 AND rel.draft = 0 AND rel.status IN (?, ?)
LIMIT 1`
	row := r.db.QueryRowContext(ctx, q, assetID, contract.ReleaseStatusActive, contract.ReleaseStatusPrerelease)
	var a Asset
	var githubAssetID sql.NullInt64
	var contentType, digest sql.NullString
	if err := row.Scan(&a.ID, &a.ReleaseID, &a.ProjectID, &githubAssetID, &a.Name, &a.Size, &contentType, &digest, &a.BrowserDownloadURL); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	a.GithubAssetID = githubAssetID.Int64 // NULL → 0(手动上传资产)
	a.ContentType = nullStringPtr(contentType)
	a.Digest = nullStringPtr(digest)
	return &a, nil
}

func (r *sqliteRepo) FindSiteByID(ctx context.Context, siteID int64) (*Site, error) {
	const q = `SELECT id, project_id, domain, download_domain, status FROM sites WHERE id = ? LIMIT 1`
	row := r.db.QueryRowContext(ctx, q, siteID)
	var s Site
	var dd sql.NullString
	if err := row.Scan(&s.ID, &s.ProjectID, &s.Domain, &dd, &s.Status); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	s.DownloadDomain = nullStringPtr(dd)
	return &s, nil
}

func (r *sqliteRepo) FindDownloadHostsBySiteID(ctx context.Context, siteID int64) ([]DownloadHost, error) {
	seen := make(map[string]bool)
	var hosts []DownloadHost
	add := func(h string) {
		h = strings.ToLower(strings.TrimSpace(h))
		if h == "" || seen[h] {
			return
		}
		seen[h] = true
		hosts = append(hosts, DownloadHost{Hostname: h})
	}

	// 1) site_hosts 中 host_type=DOWNLOAD 且 enabled 的主机
	rows, err := r.db.QueryContext(ctx, `SELECT hostname FROM site_hosts WHERE site_id = ? AND host_type = ? AND enabled = 1`, siteID, contract.HostTypeDownload)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var h string
		if err := rows.Scan(&h); err != nil {
			return nil, err
		}
		add(h)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// 2) sites.download_domain(兜底来源)
	var dd sql.NullString
	if err := r.db.QueryRowContext(ctx, `SELECT download_domain FROM sites WHERE id = ? LIMIT 1`, siteID).Scan(&dd); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return hosts, nil
		}
		return nil, err
	}
	if dd.Valid {
		add(dd.String)
	}
	return hosts, nil
}
