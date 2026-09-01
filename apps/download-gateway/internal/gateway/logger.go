package gateway

import (
	"log/slog"
	"os"
)

// newLogger 构造统一 JSON 结构化日志:字段名规范为 timestamp/level/message,
// 并附加 service=download-gateway 公共字段(依据 V1_IMPLEMENTATION_PLAN.md §25 与 M10 约定)。
func newLogger() *slog.Logger {
	h := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		ReplaceAttr: func(_ []string, a slog.Attr) slog.Attr {
			switch a.Key {
			case slog.TimeKey:
				a.Key = "timestamp"
			case slog.MessageKey:
				a.Key = "message"
			case slog.LevelKey:
				a.Key = "level"
			}
			return a
		},
	})
	return slog.New(h).With(slog.String("service", "download-gateway"))
}
