// Command gateway 是下载网关（高速直链数据面）的入口。
package main

import (
	"os"

	"github.com/cncopy/download-gateway/internal/gateway"
)

// Local binaries carry the same build identity as the Next.js apps.
var version, commit string

func main() {
	if os.Getenv("APP_VERSION") == "" {
		os.Setenv("APP_VERSION", version)
	}
	if os.Getenv("APP_COMMIT") == "" {
		os.Setenv("APP_COMMIT", commit)
	}
	gateway.Run()
}
