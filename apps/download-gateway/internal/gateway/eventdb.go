package gateway

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"modernc.org/sqlite"
	"os"
	"path/filepath"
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
	return openControl(databaseURL, true)
}

func openSQLiteEventDB(databaseURL string) (*sql.DB, error) {
	return openControl(databaseURL, false)
}

// ATTACH is scoped to a physical connection. Reattach on database/sql reconnects.
type analyticsConnector struct {
	driver.Connector
	file string
}

func (c analyticsConnector) Connect(ctx context.Context) (driver.Conn, error) {
	conn, err := c.Connector.Connect(ctx)
	if err != nil {
		return nil, err
	}
	if err := c.attach(ctx, conn.(sqlite.ExecQuerierContext)); err != nil {
		conn.Close()
		return nil, err
	}
	return conn, nil
}

func (c analyticsConnector) attach(ctx context.Context, conn sqlite.ExecQuerierContext) error {
	scalar := func(query string) (driver.Value, error) {
		rows, err := conn.QueryContext(ctx, query, nil)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		values := make([]driver.Value, 1)
		err = rows.Next(values)
		return values[0], err
	}
	found, err := scalar("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='cncopy_storage'")
	if err != nil || found == int64(0) {
		return err
	}
	present, err := scalar("SELECT count(*) FROM main.cncopy_storage")
	if err != nil || present == int64(0) {
		return err
	}
	info, err := os.Lstat(c.file)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() {
		return errors.New("invalid analytics path")
	}
	if _, err := conn.ExecContext(ctx, "ATTACH DATABASE ? AS analytics", []driver.NamedValue{{Ordinal: 1, Value: c.file}}); err != nil {
		return err
	}
	matched, err := scalar("SELECT count(*) FROM main.cncopy_storage JOIN analytics.cncopy_storage USING(id)")
	if err != nil {
		return err
	}
	if matched != int64(1) {
		return errors.New("analytics database mismatch")
	}
	return nil
}

func openControl(databaseURL string, events bool) (*sql.DB, error) {
	path, err := sqlitePath(databaseURL)
	if err != nil {
		return nil, err
	}
	// Keep ticket writes on a main-only connection. Deferred event batches
	// read the restore generation but acquire a write lock only on analytics.
	dsn := repo.BuildDSN(path, repo.ModeReadWrite) + "&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(ON)"
	file := path + ".analytics.db"
	if filepath.Base(path) == "cncopy.db" {
		file = filepath.Join(filepath.Dir(path), "analytics.db")
	}
	if _, statErr := os.Lstat(file); !events || statErr != nil {
		dsn += "&_txlock=immediate"
	}
	base, err := sqlite.NewConnector(dsn)
	if err != nil {
		return nil, err
	}
	var connector driver.Connector = base
	if events {
		connector = analyticsConnector{base, file}
	}
	db := sql.OpenDB(connector)
	db.SetMaxOpenConns(repo.MaxOpenConnsReadWrite) // SQLite 单写者,限制并发避免锁竞争(§22.14)。
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}
