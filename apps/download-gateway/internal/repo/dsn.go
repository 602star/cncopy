package repo

// dsn.go：SQLite 连接参数统一。
//
// 控制库为 SQLite 单文件，由 web/admin（TS，better-sqlite3）与 download-gateway
// （Go，modernc.org/sqlite）同机共享。两侧连接参数必须在 docs/RUNBOOK.md 的
// 「SQLite 连接参数约定」中保持一致；本文件集中 Go 侧 DSN 构造，避免魔法字符串
// 散落在各 sql.Open 调用点。

const (
	// BusyTimeoutMs 锁等待超时，与 TS 侧 packages/db/src/client.ts 的 busy_timeout 对齐。
	BusyTimeoutMs = "5000"

	// MaxOpenConnsReadOnly 只读控制库连接上限（repo，_query_only=1）。
	MaxOpenConnsReadOnly = 4

	// MaxOpenConnsReadWrite 单写者连接上限（事件写 / ticket 额度扣减）。
	MaxOpenConnsReadWrite = 1
)

// Mode 连接模式。
type Mode int

const (
	// ModeReadOnly 只读控制库（Repo 查询）。附加 _query_only=1。
	ModeReadOnly Mode = iota
	// ModeReadWrite 读写连接（事件写 / ticket 额度扣减）。附加 _journal_mode=WAL。
	ModeReadWrite
)

// BuildDSN 由已归一化的 SQLite 文件路径构造 DSN。
// path 应已去除 file: 前缀并通过 UNC 校验（见 package main 的 sqlitePath）。
func BuildDSN(path string, mode Mode) string {
	q := "_busy_timeout=" + BusyTimeoutMs
	switch mode {
	case ModeReadOnly:
		q += "&_query_only=1"
	case ModeReadWrite:
		q += "&_journal_mode=WAL"
	}
	return path + "?" + q
}
