package gateway

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// commitFetch 校验 size/digest,成功则 fsync + 原子 rename + MarkReady;任何异常绝不 READY。
func (s *server) commitFetch(ctx context.Context, rd *resolvedDownload, partialPath string, size int64, digestHex string) error {
	// 1. size 校验(与 release_assets.size 一致;size 未知时不强校验)。
	if rd.asset.Size > 0 && size != rd.asset.Size {
		return fmt.Errorf("size mismatch: got %d, want %d", size, rd.asset.Size)
	}

	// 2. digest 校验(与 release_assets.digest 一致;支持 "sha256:hex" / 裸 hex)。
	if err := verifyDigest(rd.asset.Digest, digestHex); err != nil {
		return err
	}

	// 3. 原子 rename 到 objects/ab/cd/<hash>。调用方已 fsync 并关闭 partial 句柄。
	objectPath := cacheObjectPath(s.cfg.CacheRoot, rd.cacheKey)
	if err := os.MkdirAll(filepath.Dir(objectPath), 0o755); err != nil {
		return err
	}
	if err := os.Rename(partialPath, objectPath); err != nil {
		return err
	}

	// 4. 若资产无 digest(同步自 GitHub API 时恒为空),回写实测 sha256,使前端「复制校验值」
	//    与完整性信任点真正可用。best-effort:失败不阻断下载主路径。
	s.backfillAssetDigest(ctx, rd.asset, digestHex)

	// 5. cache.db 置 READY(失败则回滚对象文件,避免 READY 元数据缺失却残留对象)。
	now := time.Now()
	expiresAt := now.Add(s.policy.ttlForSize(size))
	if err := s.cache.MarkReady(ctx, rd.cacheKey, objectPath, size, &digestHex, expiresAt, now); err != nil {
		_ = os.Remove(objectPath)
		return err
	}
	return nil
}

// backfillAssetDigest 在资产缺 digest 时,把网关实测的 sha256 回写到 release_assets.digest。
// 语义:平台实测完整性值(非上游 API 值)。仅当现有值为空时才写,绝不覆盖已有值;
// 失败仅记日志,绝不影响缓存提交与下载主路径。
func (s *server) backfillAssetDigest(ctx context.Context, asset *Asset, digestHex string) {
	assetID := asset.ID
	if s.controlDB == nil {
		return
	}
	if strings.TrimSpace(digestHex) == "" {
		return
	}
	q := `UPDATE release_assets SET digest = ? WHERE id = ? AND release_id=? AND github_asset_id=? AND size=? AND browser_download_url=? AND name=? AND (digest IS NULL OR digest = '')`
	res, err := s.controlDB.ExecContext(ctx, q, digestHex, assetID, asset.ReleaseID, asset.GithubAssetID, asset.Size, asset.BrowserDownloadURL, asset.Name)
	if err != nil {
		slog.Warn("asset_digest_backfill_failed", "asset_id", assetID, "error", err.Error())
		return
	}
	if n, _ := res.RowsAffected(); n > 0 {
		slog.Info("asset_digest_backfilled", "asset_id", assetID, "digest", digestHex)
	}
}

// verifyDigest 校验计算出的 sha256 hex 与资产 digest 是否一致。
func verifyDigest(want *string, gotHex string) error {
	if want == nil || strings.TrimSpace(*want) == "" {
		return nil // 资产无 digest 时不强校验(仅按 size 校验)
	}
	w := strings.ToLower(strings.TrimSpace(*want))
	w = strings.TrimPrefix(w, "sha256:")
	w = strings.TrimPrefix(w, "sha256=")
	w = strings.TrimSpace(w)
	if w == "" {
		return nil
	}
	if w != strings.ToLower(gotHex) {
		return fmt.Errorf("digest mismatch: got %s, want %s", gotHex, w)
	}
	return nil
}
