package gateway

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func envMap(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func validEnv() map[string]string {
	return map[string]string{
		"GATEWAY_DATABASE_URL":  "file:./data/cncopy.db",
		"TICKET_SIGNING_SECRET": "test-secret",
	}
}

func TestLoadConfigDefaults(t *testing.T) {
	cfg, err := LoadConfig(envMap(validEnv()))
	if err != nil {
		t.Fatalf("LoadConfig() error = %v", err)
	}
	if cfg.Port != 3458 {
		t.Errorf("Port = %d, want 3458", cfg.Port)
	}
	if cfg.CacheRoot != "/var/cache/release-gateway" {
		t.Errorf("CacheRoot = %q, want default", cfg.CacheRoot)
	}
	if cfg.CacheMetaDB == "" {
		t.Errorf("CacheMetaDB should default to <CacheRoot>/cache.db")
	}
	if len(cfg.TrustedGitHubHosts) == 0 {
		t.Errorf("TrustedGitHubHosts should have defaults")
	}
	if cfg.TicketSigningSecret != "test-secret" {
		t.Errorf("TicketSigningSecret = %q, want test-secret", cfg.TicketSigningSecret)
	}
	// 新增默认值
	if cfg.MgmtPort != 0 {
		t.Errorf("MgmtPort = %d, want 0 (disabled)", cfg.MgmtPort)
	}
	if cfg.MaxConcurrentDownloads != 0 {
		t.Errorf("MaxConcurrentDownloads = %d, want 0 (unlimited)", cfg.MaxConcurrentDownloads)
	}
	if cfg.CPUHighThreshold != 80 {
		t.Errorf("CPUHighThreshold = %d, want 80", cfg.CPUHighThreshold)
	}
	if cfg.CPULowThreshold != 60 {
		t.Errorf("CPULowThreshold = %d, want 60", cfg.CPULowThreshold)
	}
	if cfg.CPUThrottleRatio != 0.5 {
		t.Errorf("CPUThrottleRatio = %f, want 0.5", cfg.CPUThrottleRatio)
	}
	if !cfg.NodeSelfReport {
		t.Errorf("NodeSelfReport = false, want true (同机直写默认开启)")
	}
}

func TestLoadConfigOverrides(t *testing.T) {
	env := validEnv()
	env["GATEWAY_PORT"] = "9000"
	env["CACHE_ROOT"] = "/tmp/cache"
	env["CACHE_META_DB"] = "/tmp/cache/meta.db"
	env["TRUSTED_GITHUB_HOSTS"] = "GitHub.com, objects.githubusercontent.com ,"
	cfg, err := LoadConfig(envMap(env))
	if err != nil {
		t.Fatalf("LoadConfig() error = %v", err)
	}
	if cfg.Port != 9000 {
		t.Errorf("Port = %d, want 9000", cfg.Port)
	}
	if cfg.CacheMetaDB != "/tmp/cache/meta.db" {
		t.Errorf("CacheMetaDB = %q", cfg.CacheMetaDB)
	}
	if len(cfg.TrustedGitHubHosts) != 2 {
		t.Fatalf("TrustedGitHubHosts len = %d, want 2: %v", len(cfg.TrustedGitHubHosts), cfg.TrustedGitHubHosts)
	}
	if cfg.TrustedGitHubHosts[0] != "github.com" {
		t.Errorf("TrustedGitHubHosts[0] = %q, want github.com", cfg.TrustedGitHubHosts[0])
	}
}

func TestLoadConfigNewFields(t *testing.T) {
	env := validEnv()
	env["GATEWAY_MGMT_PORT"] = "8081"
	env["GATEWAY_MAX_CONCURRENT_DOWNLOADS"] = "200"
	env["GATEWAY_CPU_HIGH_THRESHOLD"] = "85"
	env["GATEWAY_CPU_LOW_THRESHOLD"] = "50"
	env["GATEWAY_CPU_THROTTLE_RATIO"] = "0.3"
	cfg, err := LoadConfig(envMap(env))
	if err != nil {
		t.Fatalf("LoadConfig() error = %v", err)
	}
	if cfg.MgmtPort != 8081 {
		t.Errorf("MgmtPort = %d, want 8081", cfg.MgmtPort)
	}
	if cfg.MaxConcurrentDownloads != 200 {
		t.Errorf("MaxConcurrentDownloads = %d, want 200", cfg.MaxConcurrentDownloads)
	}
	if cfg.CPUHighThreshold != 85 {
		t.Errorf("CPUHighThreshold = %d, want 85", cfg.CPUHighThreshold)
	}
	if cfg.CPULowThreshold != 50 {
		t.Errorf("CPULowThreshold = %d, want 50", cfg.CPULowThreshold)
	}
	if cfg.CPUThrottleRatio != 0.3 {
		t.Errorf("CPUThrottleRatio = %f, want 0.3", cfg.CPUThrottleRatio)
	}
}

func TestLoadConfigInvalidMgmtPort(t *testing.T) {
	for _, bad := range []string{"0", "-1", "65536", "abc"} {
		env := validEnv()
		env["GATEWAY_MGMT_PORT"] = bad
		_, err := LoadConfig(envMap(env))
		if err == nil || !strings.Contains(err.Error(), "GATEWAY_MGMT_PORT") {
			t.Errorf("LoadConfig(GATEWAY_MGMT_PORT=%q) error = %v, want GATEWAY_MGMT_PORT error", bad, err)
		}
	}
}

func TestLoadConfigInvalidMaxConcurrentDownloads(t *testing.T) {
	env := validEnv()
	env["GATEWAY_MAX_CONCURRENT_DOWNLOADS"] = "-1"
	_, err := LoadConfig(envMap(env))
	if err == nil || !strings.Contains(err.Error(), "GATEWAY_MAX_CONCURRENT_DOWNLOADS") {
		t.Errorf("LoadConfig(GATEWAY_MAX_CONCURRENT_DOWNLOADS=-1) error = %v, want error", err)
	}
}

func TestLoadConfigInvalidCPUThresholds(t *testing.T) {
	// High > 100
	env := validEnv()
	env["GATEWAY_CPU_HIGH_THRESHOLD"] = "101"
	_, err := LoadConfig(envMap(env))
	if err == nil || !strings.Contains(err.Error(), "GATEWAY_CPU_HIGH_THRESHOLD") {
		t.Errorf("LoadConfig(GATEWAY_CPU_HIGH_THRESHOLD=101) error = %v, want error", err)
	}

	// High < 1
	env = validEnv()
	env["GATEWAY_CPU_HIGH_THRESHOLD"] = "0"
	_, err = LoadConfig(envMap(env))
	if err == nil || !strings.Contains(err.Error(), "GATEWAY_CPU_HIGH_THRESHOLD") {
		t.Errorf("LoadConfig(GATEWAY_CPU_HIGH_THRESHOLD=0) error = %v, want error", err)
	}

	// Low > 100
	env = validEnv()
	env["GATEWAY_CPU_LOW_THRESHOLD"] = "101"
	_, err = LoadConfig(envMap(env))
	if err == nil || !strings.Contains(err.Error(), "GATEWAY_CPU_LOW_THRESHOLD") {
		t.Errorf("LoadConfig(GATEWAY_CPU_LOW_THRESHOLD=101) error = %v, want error", err)
	}
}

func TestLoadConfigCPUThresholdCrossover(t *testing.T) {
	// High <= Low 应报错
	env := validEnv()
	env["GATEWAY_CPU_HIGH_THRESHOLD"] = "60"
	env["GATEWAY_CPU_LOW_THRESHOLD"] = "70"
	_, err := LoadConfig(envMap(env))
	if err == nil || !strings.Contains(err.Error(), "greater than") {
		t.Errorf("LoadConfig(high=60, low=70) error = %v, want crossover error", err)
	}

	// High == Low 也应报错
	env = validEnv()
	env["GATEWAY_CPU_HIGH_THRESHOLD"] = "70"
	env["GATEWAY_CPU_LOW_THRESHOLD"] = "70"
	_, err = LoadConfig(envMap(env))
	if err == nil || !strings.Contains(err.Error(), "greater than") {
		t.Errorf("LoadConfig(high=70, low=70) error = %v, want crossover error", err)
	}
}

func TestLoadConfigInvalidCPUThrottleRatio(t *testing.T) {
	for _, bad := range []string{"1.5", "-0.1", "abc"} {
		env := validEnv()
		env["GATEWAY_CPU_THROTTLE_RATIO"] = bad
		_, err := LoadConfig(envMap(env))
		if err == nil || !strings.Contains(err.Error(), "GATEWAY_CPU_THROTTLE_RATIO") {
			t.Errorf("LoadConfig(GATEWAY_CPU_THROTTLE_RATIO=%q) error = %v, want error", bad, err)
		}
	}
}

func TestLoadConfigInvalidPort(t *testing.T) {
	for _, bad := range []string{"0", "-1", "65536", "abc", "80.5"} {
		env := validEnv()
		env["GATEWAY_PORT"] = bad
		_, err := LoadConfig(envMap(env))
		if err == nil || !strings.Contains(err.Error(), "GATEWAY_PORT") {
			t.Errorf("LoadConfig(PORT=%q) error = %v, want GATEWAY_PORT error", bad, err)
		}
	}
}

func TestLoadConfigRequiresDatabaseURL(t *testing.T) {
	env := validEnv()
	delete(env, "GATEWAY_DATABASE_URL")
	_, err := LoadConfig(envMap(env))
	if err == nil || !strings.Contains(err.Error(), "GATEWAY_DATABASE_URL") {
		t.Errorf("LoadConfig() error = %v, want GATEWAY_DATABASE_URL error", err)
	}
}

func TestLoadConfigRequiresSecret(t *testing.T) {
	env := validEnv()
	delete(env, "TICKET_SIGNING_SECRET")
	_, err := LoadConfig(envMap(env))
	if err == nil || !strings.Contains(err.Error(), "TICKET_SIGNING_SECRET") {
		t.Errorf("LoadConfig() error = %v, want TICKET_SIGNING_SECRET error", err)
	}
}

func TestLoadConfigAppSecretDerivation(t *testing.T) {
	// 与 TS 侧 packages/shared/src/app-secret.test.ts 共享同一跨语言向量。
	const wantTicket = "1de9dfe0af236c15f03abcea07375a06358520397eac007ccafe2675296f37f9"

	env := validEnv()
	delete(env, "TICKET_SIGNING_SECRET")
	env["APP_SECRET"] = "  cncopy-test-master-secret\n"
	cfg, err := LoadConfig(envMap(env))
	if err != nil {
		t.Fatalf("LoadConfig() with APP_SECRET unexpected error: %v", err)
	}
	if cfg.TicketSigningSecret != wantTicket {
		t.Errorf("TicketSigningSecret = %q, want %q", cfg.TicketSigningSecret, wantTicket)
	}

	// 显式 TICKET_SIGNING_SECRET 优先于 APP_SECRET。
	env["TICKET_SIGNING_SECRET"] = "explicit-override"
	cfg, err = LoadConfig(envMap(env))
	if err != nil {
		t.Fatalf("LoadConfig() with explicit override unexpected error: %v", err)
	}
	if cfg.TicketSigningSecret != "explicit-override" {
		t.Errorf("TicketSigningSecret = %q, want %q", cfg.TicketSigningSecret, "explicit-override")
	}

	// 纯空白 APP_SECRET 视为未配置。
	delete(env, "TICKET_SIGNING_SECRET")
	env["APP_SECRET"] = "   "
	if _, err := LoadConfig(envMap(env)); err == nil {
		t.Errorf("LoadConfig() with blank APP_SECRET should fail")
	}

	// 从 APP_RUNTIME_DIR/.app-secret 读取主密钥并派生。
	tmpDir := t.TempDir()
	runtimeSecret := filepath.Join(tmpDir, ".app-secret")
	if err := os.WriteFile(runtimeSecret, []byte("  cncopy-test-master-secret\n"), 0o600); err != nil {
		t.Fatalf("write .app-secret: %v", err)
	}
	delete(env, "APP_SECRET")
	env["APP_RUNTIME_DIR"] = tmpDir
	cfg, err = LoadConfig(envMap(env))
	if err != nil {
		t.Fatalf("LoadConfig() with APP_RUNTIME_DIR/.app-secret error: %v", err)
	}
	if cfg.TicketSigningSecret != wantTicket {
		t.Errorf("TicketSigningSecret from runtime file = %q, want %q", cfg.TicketSigningSecret, wantTicket)
	}

	// APP_SECRET_FILE 优先于 APP_RUNTIME_DIR。
	customFile := filepath.Join(tmpDir, "custom.secret")
	if err := os.WriteFile(customFile, []byte("another-master"), 0o600); err != nil {
		t.Fatalf("write custom secret: %v", err)
	}
	env["APP_SECRET_FILE"] = customFile
	cfg, err = LoadConfig(envMap(env))
	if err != nil {
		t.Fatalf("LoadConfig() with APP_SECRET_FILE error: %v", err)
	}
	if cfg.TicketSigningSecret == wantTicket || len(cfg.TicketSigningSecret) != 64 {
		t.Errorf("TicketSigningSecret from APP_SECRET_FILE = %q, expected distinct 64-char hex", cfg.TicketSigningSecret)
	}
}

func TestLoadConfigEmptyTrustedHosts(t *testing.T) {
	env := validEnv()
	env["TRUSTED_GITHUB_HOSTS"] = " , , "
	_, err := LoadConfig(envMap(env))
	if err == nil || !strings.Contains(err.Error(), "TRUSTED_GITHUB_HOSTS") {
		t.Errorf("LoadConfig() error = %v, want TRUSTED_GITHUB_HOSTS error", err)
	}
}

func TestIsPostgresURL(t *testing.T) {
	cases := map[string]bool{
		"postgres://user:pass@host/db": true,
		"postgresql://host/db":         true,
		"file:./data/cncopy.db":        false,
		"./data/cncopy.db":             false,
		"":                             false,
	}
	for in, want := range cases {
		if got := isPostgresURL(in); got != want {
			t.Errorf("isPostgresURL(%q) = %v, want %v", in, got, want)
		}
	}
}