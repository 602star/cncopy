package gateway

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// ErrNotFound 表示查询无结果。调用方据此映射为 404(资产未找到)/403(禁止)等语义。
var ErrNotFound = errors.New("repo: not found")

// Ticket 下载凭据(对应控制库 download_tickets 表)。
type Ticket struct {
	ID          int64
	TokenHash   string
	CodeID      int64
	SiteID      int64
	AssetID     int64
	ExpiresAt   time.Time
	ConsumedAt  *time.Time
	MaxRequests int64
	Status      string
}

// Asset 上游资产元数据(对应 release_assets 表)。
type Asset struct {
	ID                 int64
	ReleaseID          int64
	ProjectID          int64
	GithubAssetID      int64
	Name               string
	Size               int64
	ContentType        *string
	Digest             *string
	BrowserDownloadURL string
}

// Site 站点(对应 sites 表)。
type Site struct {
	ID             int64
	ProjectID      int64
	Domain         string
	DownloadDomain *string
	Status         string
}

// DownloadHost 允许的下载域名(来自 site_hosts.host_type=DOWNLOAD 或 sites.download_domain)。
type DownloadHost struct {
	Hostname string
}

// Repo 控制库只读访问接口。网关仅 SELECT,绝不写入控制库。
type Repo interface {
	FindTicketByTokenHash(ctx context.Context, tokenHash string) (*Ticket, error)
	FindAssetByID(ctx context.Context, assetID int64) (*Asset, error)
	FindSiteByID(ctx context.Context, siteID int64) (*Site, error)
	FindDownloadHostsBySiteID(ctx context.Context, siteID int64) ([]DownloadHost, error)
	Ping(ctx context.Context) error
	Close() error
}

// OpenRepo 建立控制库只读连接。V1 只支持 SQLite 单文件;postgres:// 前缀明确拒绝。
func OpenRepo(ctx context.Context, databaseURL string) (Repo, error) {
	if isPostgresURL(databaseURL) {
		return nil, errors.New("unsupported control DB: SQLite only (postgres is not used)")
	}
	return openSQLiteRepo(ctx, databaseURL)
}

// unixSeconds 将控制库的 Unix 秒时间戳(INTEGER)转为 time.Time。
func unixSeconds(sec int64) time.Time { return time.Unix(sec, 0) }

// nullIntToTimePtr 将可空 Unix 秒时间戳转为 *time.Time。
func nullIntToTimePtr(n sql.NullInt64) *time.Time {
	if !n.Valid {
		return nil
	}
	t := unixSeconds(n.Int64)
	return &t
}

// nullStringPtr 将可空文本列转为 *string。
func nullStringPtr(n sql.NullString) *string {
	if !n.Valid {
		return nil
	}
	return &n.String
}

// lowerTrim 小写并去空格,用于域名归一化。
func lowerTrim(s string) string {
	return strings.ToLower(strings.TrimSpace(s))
}
