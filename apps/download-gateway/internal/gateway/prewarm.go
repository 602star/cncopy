package gateway

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

const prewarmBudget int64 = 256 << 20

// 从近一天实际成功的整文件下载选出热门资产，同时纳入热门项目最近发布的稳定版。
// 每个热门项目最多提前拉取一个尚未产生下载的新文件，避免一次发布占满一轮预算。
func (s *server) prewarmCandidates(ctx context.Context, now time.Time) ([]int64, error) {
	const query = `
 WITH hot AS (
   SELECT d.asset_id, a.project_id, count(DISTINCT d.ticket_id) AS hits
   FROM download_sessions d JOIN release_assets a ON a.id=d.asset_id
   JOIN sites st ON st.id=d.site_id AND st.project_id=a.project_id
   WHERE d.created_at >= ? AND d.created_at <= ? AND d.outcome='success'
     AND d.range_count=0 AND d.bytes_sent>=a.size AND a.size>0
   GROUP BY d.asset_id, a.project_id HAVING count(DISTINCT d.ticket_id)>=3
 ), popular AS (SELECT project_id, max(hits) AS hits FROM hot GROUP BY project_id),
 candidates AS (
   SELECT a.id, h.hits, p.hits AS popularity, r.published_at,
     row_number() OVER (PARTITION BY a.project_id ORDER BY r.published_at DESC, r.id DESC, a.id) AS pos
   FROM popular p JOIN projects pr ON pr.id=p.project_id AND pr.status='ACTIVE' AND pr.github_visibility='PUBLIC'
   JOIN releases r ON r.project_id=pr.id AND r.source='GITHUB' AND r.draft=0 AND r.status='ACTIVE' AND r.prerelease=0
   JOIN release_assets a ON a.release_id=r.id AND a.project_id=pr.id
   LEFT JOIN hot h ON h.asset_id=a.id
   WHERE a.withdrawn=0 AND a.size BETWEEN 1 AND ? AND a.browser_download_url LIKE 'https://%'
     AND (h.hits IS NOT NULL OR r.published_at BETWEEN ? AND ?)
 )
 SELECT id FROM candidates WHERE hits IS NOT NULL OR pos=1
 ORDER BY (hits IS NULL) DESC, coalesce(hits,popularity) DESC, published_at DESC, id LIMIT 24`
	since := now.Add(-24 * time.Hour).Unix()
	rows, err := s.controlDB.QueryContext(ctx, query, since, now.Unix(), prewarmBudget, since, now.Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []int64
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// 与用户下载共享同一把回源锁、可信来源校验和完整性校验。后台任务不签发票据，也不写下载会话。
func (s *server) prewarmOne(ctx context.Context, asset *Asset) (bool, error) {
	key := cacheKeyForAsset(asset)
	entry, owner := s.flight.acquire(key)
	if !owner {
		return false, nil
	}
	entry.prewarm = true
	defer s.flight.release(entry)
	obj, err := s.cache.Get(ctx, key)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return false, err
	}
	if err == nil && usableCache(obj, asset) {
		return false, nil
	}
	if asset.Size <= 0 || asset.Size > s.policy.MaxObjectSize {
		return false, nil
	}
	reserved := s.reserveCache(asset.Size)
	if reserved == nil {
		return false, nil
	}
	defer reserved.release()
	// 留出正常请求等待同一文件的时间，预热不做重试。
	ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	s.metrics.activeOriginFetches.Add(1)
	defer s.metrics.activeOriginFetches.Add(-1)
	resp, err := s.fetchUpstream(ctx, asset.BrowserDownloadURL, "")
	if err != nil {
		return true, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || (resp.ContentLength >= 0 && resp.ContentLength != asset.Size) {
		return true, fmt.Errorf("unexpected origin status or size: %d/%d", resp.StatusCode, resp.ContentLength)
	}
	path := cachePartialPath(s.cfg.CacheRoot, key)
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return true, err
	}
	file, err := os.CreateTemp(filepath.Dir(path), "warm-*.partial")
	if err != nil {
		return true, err
	}
	defer os.Remove(file.Name())
	defer file.Close()
	digest := sha256.New()
	n, err := io.Copy(io.MultiWriter(file, digest), io.LimitReader(resp.Body, asset.Size))
	s.metrics.originBytes.Add(n)
	if err != nil {
		return true, err
	}
	if n != asset.Size {
		return true, io.ErrUnexpectedEOF
	}
	if _, err = io.ReadFull(resp.Body, make([]byte, 1)); err != io.EOF {
		return true, fmt.Errorf("unexpected trailing data")
	}
	if err = file.Sync(); err != nil {
		return true, err
	}
	if err = file.Close(); err != nil {
		return true, err
	}
	rd := &resolvedDownload{asset: asset, cacheKey: key}
	return true, s.commitFetch(ctx, rd, file.Name(), n, hex.EncodeToString(digest.Sum(nil)))
}

func (s *server) canPrewarm() bool {
	return s.cfg.PrewarmEnabled && s.controlDB != nil && s.routingReady() &&
		!s.cpuMon.isThrottled() && s.metrics.activeOriginFetches.Load() == 0 && s.metrics.activeDownloads.Load() == 0
}

func (s *server) runPrewarm(ctx context.Context) {
	if !s.canPrewarm() {
		return
	}
	ids, err := s.prewarmCandidates(ctx, time.Now())
	if err != nil {
		slog.Warn("prewarm_query_failed", "error", err)
		return
	}
	remaining := prewarmBudget
	attempts := 0
	for _, id := range ids {
		if ctx.Err() != nil || attempts >= 3 || !s.canPrewarm() {
			return
		}
		asset, err := s.repo.FindAssetByID(ctx, id)
		if err != nil || isLocalAsset(asset) || asset.Size <= 0 || asset.Size > remaining || asset.Size > s.policy.MaxObjectSize {
			continue
		}
		started, err := s.prewarmOne(ctx, asset)
		if started {
			attempts++
			remaining -= asset.Size
		}
		if err != nil {
			s.metrics.prewarmErrors.Add(1)
			// 上游错误可能包含临时签名 URL，不记录完整错误。
			slog.Warn("prewarm_failed", "asset_id", id)
		} else if started {
			s.metrics.prewarmSuccess.Add(1)
			slog.Info("prewarm_completed", "asset_id", id, "bytes", asset.Size)
		}
	}
}
