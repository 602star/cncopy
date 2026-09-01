package gateway

import "strings"

// classifyUserAgent 将 User-Agent 归一化为粗粒度类别,供统计「设备/客户端类型」分布。
// 分类顺序:bot 优先(避免爬虫 UA 被误判为 mobile/desktop)。
func classifyUserAgent(ua string) string {
	ua = strings.ToLower(strings.TrimSpace(ua))
	if ua == "" {
		return "other"
	}

	// 爬虫 / 自动化客户端。
	botTokens := []string{
		"bot", "spider", "crawler", "curl", "wget", "python-requests",
		"python-urllib", "go-http-client", "okhttp", "libwww", "headless",
		"facebookexternalhit", "slackbot", "discordbot", "telegrambot",
		"bytespider", "bingbot", "googlebot", "baiduspider",
	}
	for _, t := range botTokens {
		if strings.Contains(ua, t) {
			return "bot"
		}
	}

	// 移动端。
	mobileTokens := []string{
		"android", "iphone", "ipad", "ipod", "mobile", "windows phone", "blackberry",
	}
	for _, t := range mobileTokens {
		if strings.Contains(ua, t) {
			return "mobile"
		}
	}

	// 桌面(存在明确桌面 OS 标识)。
	if strings.Contains(ua, "windows") ||
		strings.Contains(ua, "macintosh") ||
		strings.Contains(ua, "mac os x") ||
		strings.Contains(ua, "linux") ||
		strings.Contains(ua, "x11") ||
		strings.Contains(ua, "cros") {
		return "desktop"
	}

	return "other"
}
