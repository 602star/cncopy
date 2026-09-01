// Command gateway 是下载网关（高速直链数据面）的入口。
// 所有核心逻辑位于 internal/gateway（server 结构体与装配），此处仅启动 Run。
package main

import "github.com/cncopy/download-gateway/internal/gateway"

func main() {
	gateway.Run()
}
