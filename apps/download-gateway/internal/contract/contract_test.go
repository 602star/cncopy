package contract

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// 契约测试：读取仓库根 contracts/*.json，断言本包常量与 HMAC 实现一致。
// 单一事实源为 JSON 文件；TS 侧（packages/shared）有对等测试。任一侧偏离即测试失败。

func findContractsDir() string {
	dir, err := os.Getwd()
	if err != nil {
		dir = "."
	}
	for i := 0; i < 16; i++ {
		if _, err := os.Stat(filepath.Join(dir, "contracts", "ticket.json")); err == nil {
			return filepath.Join(dir, "contracts")
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			break
		}
		dir = parent
	}
	return filepath.Join(dir, "contracts")
}

func readJSON(t *testing.T, path string, v any) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("读取契约文件失败 %s: %v", path, err)
	}
	if err := json.Unmarshal(b, v); err != nil {
		t.Fatalf("解析契约文件失败 %s: %v", path, err)
	}
}

type ticketGolden struct {
	Secret      string `json:"secret"`
	Token       string `json:"token"`
	ExpectedHex string `json:"expected_hex"`
}

type ticketContract struct {
	GoldenVectors []ticketGolden `json:"golden_vectors"`
}

type redeemGolden struct {
	Pepper         string `json:"pepper"`
	NormalizedCode string `json:"normalized_code"`
	ExpectedHex    string `json:"expected_hex"`
}

type redeemContract struct {
	GoldenVectors []redeemGolden `json:"golden_vectors"`
}

type enumsContract struct {
	Enums map[string][]string `json:"enums"`
}

func TestContractEnumsMatchJSON(t *testing.T) {
	var c enumsContract
	readJSON(t, filepath.Join(findContractsDir(), "enums.json"), &c)

	cases := map[string][]string{
		"TicketStatus":     {TicketStatusActive, TicketStatusExpired, TicketStatusRevoked},
		"HostType":         {HostTypePrimary, HostTypeAlias, HostTypeDownload},
		"DistributionType": {DistributionTypeGithub, DistributionTypePan, DistributionTypeDirect, DistributionTypeUpload},
		"ReleaseStatus": {
			ReleaseStatusActive, ReleaseStatusPrerelease, ReleaseStatusDraft,
			ReleaseStatusSuspectedRemoved, ReleaseStatusRemoved, ReleaseStatusArchived,
		},
		"CacheStatus": {
			CacheStatusMiss, CacheStatusFetching, CacheStatusPartial,
			CacheStatusReady, CacheStatusExpired, CacheStatusInvalid,
		},
		"SiteStatus": {SiteStatusDraft, SiteStatusActive, SiteStatusDisabled},
		"SyncStatus": {SyncStatusOk, SyncStatusError},
	}

	for name, constants := range cases {
		canonical, ok := c.Enums[name]
		if !ok {
			t.Errorf("契约 enums.json 缺少枚举 %s", name)
			continue
		}
		set := map[string]bool{}
		for _, v := range canonical {
			set[v] = true
		}
		for _, v := range constants {
			if !set[v] {
				t.Errorf("常量 %s=%q 不在契约规范集合 %v 中", name, v, canonical)
			}
		}
		if len(set) != len(constants) {
			t.Errorf("契约规范集合 %s=%v 与常量 %v 数量不一致（存在单侧新增/缺失）", name, canonical, constants)
		}
	}
}

func TestContractHashTicketTokenMatchesJSON(t *testing.T) {
	var c ticketContract
	readJSON(t, filepath.Join(findContractsDir(), "ticket.json"), &c)

	for _, v := range c.GoldenVectors {
		if got := HashTicketToken(v.Secret, v.Token); got != v.ExpectedHex {
			t.Errorf("HashTicketToken(%q, %q) = %s, want %s", v.Secret, v.Token, got, v.ExpectedHex)
		}
	}
}

func TestContractHashCodeMatchesJSON(t *testing.T) {
	var c redeemContract
	readJSON(t, filepath.Join(findContractsDir(), "redeem.json"), &c)

	for _, v := range c.GoldenVectors {
		if got := HashCode(v.Pepper, v.NormalizedCode); got != v.ExpectedHex {
			t.Errorf("HashCode(%q, %q) = %s, want %s", v.Pepper, v.NormalizedCode, got, v.ExpectedHex)
		}
	}
}
