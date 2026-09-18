module github.com/cncopy/download-gateway

go 1.26

// 标准库补丁下限：go1.26.5 及以下存在 5 个可达漏洞
// (GO-2026-6218 net/url、GO-2026-6090 crypto/tls、GO-2026-6089 net/http、
//  GO-2026-5972 encoding/asn1、GO-2026-5026 net/http)，均于 go1.26.6 修复。
// 该指令使本地/新机器在 GOTOOLCHAIN=auto 下自动获取 >=1.26.6 的工具链，
// 避免落到有漏洞的旧补丁版本。
toolchain go1.26.6

require (
	github.com/oschwald/geoip2-golang v1.13.0
	golang.org/x/sys v0.47.0
	modernc.org/sqlite v1.56.0
)

require (
	github.com/dustin/go-humanize v1.0.1 // indirect
	github.com/google/uuid v1.6.0 // indirect
	github.com/mattn/go-isatty v0.0.24 // indirect
	github.com/ncruces/go-strftime v1.0.0 // indirect
	github.com/oschwald/maxminddb-golang v1.13.0 // indirect
	github.com/remyoudompheng/bigfft v0.0.0-20230129092748-24d4a6f8daec // indirect
	modernc.org/libc v1.74.4 // indirect
	modernc.org/mathutil v1.7.1 // indirect
	modernc.org/memory v1.11.0 // indirect
)
