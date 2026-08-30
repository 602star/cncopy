import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHostname, resolveHost, type HostRecord, type SiteRecord } from './host';
import { HostType } from './enums';

const activeSite: SiteRecord = { id: 1, domain: 'project-a.cn', status: 'ACTIVE' };
const otherSite: SiteRecord = { id: 2, domain: 'project-b.cn', status: 'ACTIVE' };
const disabledSite: SiteRecord = { id: 3, domain: 'old.cn', status: 'DISABLED' };

const hosts: HostRecord[] = [
  { hostname: 'project-a.cn', host_type: 'PRIMARY', site_id: 1, enabled: true, is_canonical: true },
  { hostname: 'www.project-a.cn', host_type: 'ALIAS', site_id: 1, enabled: true, is_canonical: false },
  { hostname: 'dl.project-a.cn', host_type: 'DOWNLOAD', site_id: 1, enabled: true, is_canonical: false },
  { hostname: 'disabled.project-a.cn', host_type: 'ALIAS', site_id: 1, enabled: false, is_canonical: false },
  { hostname: 'project-b.cn', host_type: 'PRIMARY', site_id: 2, enabled: true, is_canonical: true },
  { hostname: 'old.cn', host_type: 'PRIMARY', site_id: 3, enabled: true, is_canonical: true },
];

test('normalizeHostname: lowercase', () => {
  assert.equal(normalizeHostname('Project-A.CN'), 'project-a.cn');
});

test('normalizeHostname: strip port', () => {
  assert.equal(normalizeHostname('project-a.cn:3000'), 'project-a.cn');
});

test('normalizeHostname: strip trailing dot', () => {
  assert.equal(normalizeHostname('project-a.cn.'), 'project-a.cn');
});

test('normalizeHostname: empty / null', () => {
  assert.equal(normalizeHostname(null), '');
  assert.equal(normalizeHostname(''), '');
});

test('resolveHost: PRIMARY resolve', () => {
  const r = resolveHost('project-a.cn', hosts, [activeSite, otherSite, disabledSite]);
  assert.equal(r.kind, 'primary');
  if (r.kind === 'primary') {
    assert.equal(r.site.id, 1);
    assert.equal(r.host.host_type, HostType.PRIMARY);
  }
});

test('resolveHost: ALIAS redirect to PRIMARY', () => {
  const r = resolveHost('www.project-a.cn', hosts, [activeSite, otherSite, disabledSite]);
  assert.equal(r.kind, 'alias');
  if (r.kind === 'alias') {
    assert.equal(r.redirectTo, 'project-a.cn');
    assert.equal(r.site.id, 1);
  }
});

test('resolveHost: DOWNLOAD resolve to owning site', () => {
  const r = resolveHost('dl.project-a.cn', hosts, [activeSite, otherSite, disabledSite]);
  assert.equal(r.kind, 'download');
  if (r.kind === 'download') {
    assert.equal(r.site.id, 1);
  }
});

test('resolveHost: unknown host has no fallback', () => {
  assert.equal(resolveHost('unknown.cn', hosts, [activeSite, otherSite, disabledSite]).kind, 'unknown');
});

test('resolveHost: disabled host', () => {
  assert.equal(
    resolveHost('disabled.project-a.cn', hosts, [activeSite, otherSite, disabledSite]).kind,
    'disabled',
  );
});

test('resolveHost: disabled site resolves to disabled', () => {
  assert.equal(resolveHost('old.cn', hosts, [activeSite, otherSite, disabledSite]).kind, 'disabled');
});

test('resolveHost: case normalization', () => {
  assert.equal(resolveHost('PROJECT-A.CN', hosts, [activeSite]).kind, 'primary');
});

test('resolveHost: host with port', () => {
  assert.equal(resolveHost('project-a.cn:8080', hosts, [activeSite]).kind, 'primary');
});

test('resolveHost: cross-site access attempt does not leak', () => {
  // 每个 hostname 只映射到自己的 site;project-a 的 host 绝不解析到 project-b。
  const a = resolveHost('project-a.cn', hosts, [activeSite, otherSite]);
  const b = resolveHost('project-b.cn', hosts, [activeSite, otherSite]);
  assert.equal(a.kind, 'primary');
  assert.equal(b.kind, 'primary');
  if (a.kind === 'primary' && b.kind === 'primary') {
    assert.equal(a.site.id, 1);
    assert.equal(b.site.id, 2);
    assert.notEqual(a.site.id, b.site.id);
  }
});
