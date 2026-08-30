import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeReleaseStatus, planSync, type ExistingRelease, type IncomingRelease } from './plan';

function inc(over: Partial<IncomingRelease> & { github_release_id: number }): IncomingRelease {
  return {
    tag: `v${over.github_release_id}`,
    name: null,
    body: null,
    published_at: null,
    draft: false,
    prerelease: false,
    assets: [],
    ...over,
  };
}

test('computeReleaseStatus: draft / prerelease / active', () => {
  assert.equal(computeReleaseStatus({ draft: true, prerelease: false }), 'DRAFT');
  assert.equal(computeReleaseStatus({ draft: false, prerelease: true }), 'PRERELEASE');
  assert.equal(computeReleaseStatus({ draft: false, prerelease: false }), 'ACTIVE');
});

test('planSync: present release goes to upserts (restored)', () => {
  const existing: ExistingRelease[] = [{ github_release_id: 1, status: 'SUSPECTED_REMOVED' }];
  const incoming: IncomingRelease[] = [inc({ github_release_id: 1 })];
  const plan = planSync(existing, incoming);
  assert.equal(plan.upserts.length, 1);
  assert.equal(plan.suspectIds.length, 0);
  assert.equal(plan.removeIds.length, 0);
});

test('planSync: absent ACTIVE → SUSPECTED_REMOVED (one miss)', () => {
  const existing: ExistingRelease[] = [{ github_release_id: 1, status: 'ACTIVE' }];
  const plan = planSync(existing, []);
  assert.deepEqual(plan.suspectIds, [1]);
  assert.deepEqual(plan.removeIds, []);
});

test('planSync: absent SUSPECTED_REMOVED → REMOVED (confirmed)', () => {
  const existing: ExistingRelease[] = [{ github_release_id: 1, status: 'SUSPECTED_REMOVED' }];
  const plan = planSync(existing, []);
  assert.deepEqual(plan.removeIds, [1]);
  assert.deepEqual(plan.suspectIds, []);
});

test('planSync: REMOVED stays REMOVED (no further transition)', () => {
  const existing: ExistingRelease[] = [{ github_release_id: 1, status: 'REMOVED' }];
  const plan = planSync(existing, []);
  assert.deepEqual(plan.suspectIds, []);
  assert.deepEqual(plan.removeIds, []);
});

test('planSync: absent PRERELEASE → SUSPECTED_REMOVED', () => {
  const existing: ExistingRelease[] = [{ github_release_id: 2, status: 'PRERELEASE' }];
  const plan = planSync(existing, []);
  assert.deepEqual(plan.suspectIds, [2]);
});

test('planSync: DRAFT absence is not removed (avoid false positive)', () => {
  const existing: ExistingRelease[] = [{ github_release_id: 3, status: 'DRAFT' }];
  const plan = planSync(existing, []);
  assert.deepEqual(plan.suspectIds, []);
  assert.deepEqual(plan.removeIds, []);
});

test('planSync: mixed transitions', () => {
  const existing: ExistingRelease[] = [
    { github_release_id: 1, status: 'ACTIVE' },
    { github_release_id: 2, status: 'SUSPECTED_REMOVED' },
    { github_release_id: 3, status: 'ACTIVE' },
    { github_release_id: 4, status: 'REMOVED' },
  ];
  const incoming: IncomingRelease[] = [inc({ github_release_id: 3 })];
  const plan = planSync(existing, incoming);
  assert.deepEqual(plan.suspectIds, [1]);
  assert.deepEqual(plan.removeIds, [2]);
  assert.equal(plan.upserts.length, 1);
});

test('planSync: 手动版本（github_release_id=null）不计入 suspect/remove', () => {
  const existing: ExistingRelease[] = [
    { github_release_id: null, status: 'ACTIVE' },
    { github_release_id: null, status: 'SUSPECTED_REMOVED' },
    { github_release_id: 5, status: 'ACTIVE' },
  ];
  const plan = planSync(existing, []);
  // 只有 github_release_id=5 的 ACTIVE 被标记；两个 null 行被跳过。
  assert.deepEqual(plan.suspectIds, [5]);
  assert.deepEqual(plan.removeIds, []);
});
