package gateway

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"github.com/cncopy/download-gateway/internal/repo"
)

// openEventDB 打开用于写 download_sessions / download_events 的数据库连接。
//
// 与只读仓库不同,这里需要写权限。V1 只支持 SQLite 单文件;postgres:// 前缀明确拒绝。
func openEventDB(databaseURL string) (*sql.DB, error) {
	if isPostgresURL(databaseURL) {
		return nil, errors.New("unsupported event DB: SQLite only (postgres is not used)")
	}
	return openSQLiteEventDB(databaseURL)
}

func openSQLiteEventDB(databaseURL string) (*sql.DB, error) {
	path, err := sqlitePath(databaseURL)
	if err != nil {
		return nil, err
	}
	// 批量事件在同一事务中先读 user_version 再写入。预先取得写锁，
	// 避免扣次并发提交导致读快照无法升级，绕过 busy_timeout 直接报 BUSY。
	dsn := repo.BuildDSN(path, repo.ModeReadWrite) + "&_txlock=immediate&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(ON)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(repo.MaxOpenConnsReadWrite) // SQLite 单写者,限制并发避免锁竞争(§22.14)。
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}
