import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { createDb, createPool, migrationsFolder, projects, sites, contentState, contentRevision,
  ensureContentBaseline, saveContentDraft, publishContentDraft, ContentConflictError } from '@cncopy/db';
import { saveReleaseSummary } from './workflow';
import { emptyContent, serializeSiteContent } from './content';

function fixture() {
  const pool = createPool(':memory:');
  for (const file of readdirSync(migrationsFolder()).filter(f => f.endsWith('.sql')).sort()) {
    pool.exec(readFileSync(path.join(migrationsFolder(), file), 'utf8'));
  }
  const db = createDb(pool);
  const project = db.insert(projects).values({ key: 'workflow', name: 'Workflow' }).returning().get()!;
  const site = db.insert(sites).values({ project_id: project.id, domain: 'workflow.example.cn' }).returning().get()!;
  const baseline = ensureContentBaseline(db, site.id, serializeSiteContent(emptyContent));
  return { pool, db, site, baseline };
}

test('draft isolation, optimistic conflict, publish and restore preserve immutable history', () => {
  const { pool, db, site, baseline } = fixture();
  try {
    const json = serializeSiteContent({ ...emptyContent, home: { ...emptyContent.home, heroTitle: '草稿标题' } });
    const saved = saveContentDraft(db, site.id, json, baseline.version);
    assert.equal(contentState(db, site.id)?.content_json, baseline.content_json);
    assert.throws(() => saveContentDraft(db, site.id, 'stale', baseline.version), ContentConflictError);
    assert.throws(() => publishContentDraft(db, site.id, saved.draft_revision_id!, baseline.version), ContentConflictError);
    const published = publishContentDraft(db, site.id, saved.draft_revision_id!, saved.version);
    assert.equal(published.content_json, json);
    assert.equal(published.file_sync_pending, true);
    const restored = saveContentDraft(db, site.id, baseline.content_json, published.version, 'restore');
    assert.equal(restored.content_json, json, '恢复不直接改线上');
    assert.notEqual(restored.draft_revision_id, baseline.published_revision_id);
    assert.equal(contentRevision(db, site.id, saved.draft_revision_id!)?.content_json, json);
    assert.equal(contentRevision(db, site.id + 1, saved.draft_revision_id!), undefined, '版本不能跨站读取');
    assert.equal(publishContentDraft(db, site.id, restored.draft_revision_id!, restored.version).content_json, baseline.content_json);
  } finally { pool.close(); }
});


test('summary publish refuses unrelated drafts and preserves site fields', () => {
  const { pool, db, site, baseline } = fixture();
  try {
    const draft = saveContentDraft(db, site.id, serializeSiteContent({ ...emptyContent,
      home: { ...emptyContent.home, heroTitle: '未发布首页' } }), baseline.version);
    const input = { tag: 'v1', summary: '中文摘要', sourceHash: 'a'.repeat(64), version: draft.version, publish: true };
    assert.throws(() => saveReleaseSummary(db, site.id, 'workflow-test', input), /未发布修改/);
    assert.equal(contentState(db, site.id)?.version, draft.version);
    const saved = saveReleaseSummary(db, site.id, 'workflow-test', { ...input, publish: false });
    assert.equal(saved.content.home.heroTitle, '未发布首页');
    assert.equal(saved.published.releaseSummaries.length, 0);
    const restored = saveContentDraft(db, site.id, baseline.content_json, saved.version);
    const summary = saveReleaseSummary(db, site.id, 'workflow-test', { ...input, version: restored.version, publish: false });
    const published = saveReleaseSummary(db, site.id, 'workflow-test', { ...input, version: summary.version });
    assert.equal(published.published.releaseSummaries.length, 1);
    assert.equal(published.published.releaseSummaries[0]?.summary, '中文摘要');
  } finally { pool.close(); }
});
