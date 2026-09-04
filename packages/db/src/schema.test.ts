import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DistributionType, ReleaseSource } from '@cncopy/shared';
import * as schema from './schema';

test('schema exports the M1 baseline tables', () => {
  const tables = [
    'projects',
    'sites',
    'siteHosts',
    'releases',
    'releaseAssets',
    'assetDistributions',
    'redeemBatches',
    'redeemCodes',
    'downloadTickets',
    'downloadSessions',
    'downloadEvents',
    'adSlots',
    'adCampaigns',
    'adPlacements',
    'adEvents',
    'auditLogs',
    'gatewayNodes',
    'gatewayMetrics',
    // V2 新增
    'settings',
    'adminSessions',
    // 异步同步任务
    'syncJobs',
  ];
  const exported = schema as unknown as Record<string, unknown>;
  for (const name of tables) {
    assert.ok(exported[name], `missing table export: ${name}`);
  }
});

test('releases.source defaults to GITHUB and github ids are nullable', () => {
  const r = schema.releases as unknown as Record<string, unknown>;
  const a = schema.releaseAssets as unknown as Record<string, unknown>;

  const source = r['source'] as { notNull: boolean; hasDefault: boolean; default: unknown };
  assert.equal(source.notNull, true, 'source should be NOT NULL');
  assert.equal(source.hasDefault, true, 'source should have a default');
  assert.equal(source.default, 'GITHUB', 'source default should be GITHUB');

  const githubReleaseId = r['github_release_id'] as { notNull: boolean };
  assert.equal(githubReleaseId.notNull, false, 'github_release_id should be nullable');

  const githubAssetId = a['github_asset_id'] as { notNull: boolean };
  assert.equal(githubAssetId.notNull, false, 'github_asset_id should be nullable');
});

test('shared enums expose UPLOAD distribution and MANUAL source', () => {
  assert.equal(DistributionType.UPLOAD, 'UPLOAD');
  assert.equal(ReleaseSource.GITHUB, 'GITHUB');
  assert.equal(ReleaseSource.MANUAL, 'MANUAL');
});
