package gateway

import (
	"path/filepath"
	"runtime"
	"testing"
)

// mmdbPaths 返回仓库根 data/ 下三个 GeoLite2 文件路径;文件不存在时返回空串。
// 测试仅在文件存在时启用(CI 环境可能未放置 mmdb)。
func mmdbPaths() (country, city, asn string) {
	_, thisFile, _, _ := runtime.Caller(0)
	root := filepath.Join(filepath.Dir(thisFile), "..", "..", "data")
	country = filepath.Join(root, "GeoLite2-Country.mmdb")
	city = filepath.Join(root, "GeoLite2-City.mmdb")
	asn = filepath.Join(root, "GeoLite2-ASN.mmdb")
	if !fileExists(country) {
		country = ""
	}
	if !fileExists(city) {
		city = ""
	}
	if !fileExists(asn) {
		asn = ""
	}
	return
}

func TestGeoIPLookups(t *testing.T) {
	country, city, asn := mmdbPaths()
	if country == "" && city == "" && asn == "" {
		t.Skip("no mmdb files present under data/")
	}
	r := newGeoIPResolver(country, city, asn)
	if r == nil {
		t.Fatal("expected resolver, got nil")
	}
	defer r.Close()

	// 8.8.8.8 = Google LLC, 美国。
	ip := "8.8.8.8"
	if country != "" {
		if got := r.lookupCountry(ip); got != "US" {
			t.Errorf("lookupCountry(8.8.8.8) = %q, want US", got)
		}
	}
	if asn != "" {
		if got := r.lookupASNOrg(ip); got != "Google LLC" {
			t.Errorf("lookupASNOrg(8.8.8.8) = %q, want Google LLC", got)
		}
	}
	// 城市名可能为空(anycast IP),仅断言不 panic 且非空时不报错。
	_ = r.lookupCity(ip)

	// 非法 IP 应返回空串而非 panic。
	if got := r.lookupCountry("not-an-ip"); got != "" {
		t.Errorf("lookupCountry(invalid) = %q, want empty", got)
	}
}

func TestGeoIPNilResolver(t *testing.T) {
	var r *geoIPResolver
	if r.lookupCountry("8.8.8.8") != "" || r.lookupCity("8.8.8.8") != "" || r.lookupASNOrg("8.8.8.8") != "" {
		t.Fatal("nil resolver should return empty strings")
	}
	r.Close() // 幂等,不应 panic
}
