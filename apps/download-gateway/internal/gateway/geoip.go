package gateway

import (
	"log/slog"
	"net"

	"github.com/oschwald/geoip2-golang"
)

// geoIPResolver 可选的 GeoIP 解析器,支持国家/城市/ASN 三类库(各自独立、均可缺省)。
// 任一库未配置或加载失败时,对应查询静默返回空串;绝不改变下载结果。
type geoIPResolver struct {
	country *geoip2.Reader // GeoLite2-Country(主国家来源)
	city    *geoip2.Reader // GeoLite2-City(城市名;兼作国家来源兜底)
	asn     *geoip2.Reader // GeoLite2-ASN(自治域/运营商)
}

// newGeoIPResolver 从三条可选路径加载解析器;全部缺失或加载失败返回 nil。
func newGeoIPResolver(countryPath, cityPath, asnPath string) *geoIPResolver {
	r := &geoIPResolver{}
	if countryPath != "" {
		if db, err := geoip2.Open(countryPath); err == nil {
			r.country = db
		} else {
			slog.Warn("geoip_country_open_error", "path", countryPath, "error", err.Error())
		}
	}
	if cityPath != "" {
		if db, err := geoip2.Open(cityPath); err == nil {
			r.city = db
		} else {
			slog.Warn("geoip_city_open_error", "path", cityPath, "error", err.Error())
		}
	}
	if asnPath != "" {
		if db, err := geoip2.Open(asnPath); err == nil {
			r.asn = db
		} else {
			slog.Warn("geoip_asn_open_error", "path", asnPath, "error", err.Error())
		}
	}
	if r.country == nil && r.city == nil && r.asn == nil {
		return nil
	}
	return r
}

// lookupCountry 返回 IP 的 ISO 3166-1 alpha-2 国家码;优先 Country 库,缺失时用 City 库兜底。
func (g *geoIPResolver) lookupCountry(ip string) string {
	if g == nil {
		return ""
	}
	parsed := net.ParseIP(ip)
	if parsed == nil {
		return ""
	}
	if g.country != nil {
		if rec, err := g.country.Country(parsed); err == nil {
			return rec.Country.IsoCode
		}
	}
	if g.city != nil {
		if rec, err := g.city.Country(parsed); err == nil {
			return rec.Country.IsoCode
		}
	}
	return ""
}

// lookupCity 返回 IP 的城市名(优先中文,兜底英文);无 City 库或未知返回空串。
func (g *geoIPResolver) lookupCity(ip string) string {
	if g == nil || g.city == nil {
		return ""
	}
	parsed := net.ParseIP(ip)
	if parsed == nil {
		return ""
	}
	rec, err := g.city.City(parsed)
	if err != nil {
		return ""
	}
	if n := rec.City.Names["zh-CN"]; n != "" {
		return n
	}
	return rec.City.Names["en"]
}

// lookupASNOrg 返回 IP 的自治域组织名(如 "Google LLC");无 ASN 库或未知返回空串。
func (g *geoIPResolver) lookupASNOrg(ip string) string {
	if g == nil || g.asn == nil {
		return ""
	}
	parsed := net.ParseIP(ip)
	if parsed == nil {
		return ""
	}
	rec, err := g.asn.ASN(parsed)
	if err != nil {
		return ""
	}
	return rec.AutonomousSystemOrganization
}

// Close 释放全部底层 mmdb 句柄(幂等)。
func (g *geoIPResolver) Close() {
	if g == nil {
		return
	}
	for _, db := range []*geoip2.Reader{g.country, g.city, g.asn} {
		if db != nil {
			db.Close()
		}
	}
	g.country, g.city, g.asn = nil, nil, nil
}
