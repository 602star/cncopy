import assert from 'node:assert/strict';
import { buildInfo } from './version.mjs';
import console from 'node:console';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

/* global fetch, AbortSignal */

assert.ok(process.env.CNCOPY_DATA_DIR && process.env.CNCOPY_CONTENT_DIR, 'Run via smoke-docker.sh with disposable mounts');
const web = process.env.SMOKE_WEB_URL || 'http://localhost:3456';
const admin = process.env.SMOKE_ADMIN_URL || 'http://localhost:3457';
async function request(base, route, options = {}, status = 200) {
  const response = await fetch(base + route, { ...options, signal: AbortSignal.timeout(15000) });
  assert.equal(response.status, status, `${route}: ${response.status} ${await response.clone().text()}`);
  return response;
}
const home = await (await request(web, '/', { headers: { host: 'demo.example.cn' } })).text();
const contentFile = path.join(process.env.CNCOPY_CONTENT_DIR, 'sites/demo-project/site-content.json');
const content = JSON.parse(readFileSync(contentFile, 'utf8'));
assert.ok(home.includes(content.home.heroTitle), 'Filesystem fallback content missing');
await request(web, '/favicon.svg');
const loginPage = await (await request(admin, '/login')).text();
for (const [base, html] of [[web, home], [admin, loginPage]]) {
  const urls = [...html.matchAll(/(?:src|href)="([^"<>]+)"/g)].map((match) => match[1]).filter((url) => url.startsWith('/_next/static/'));
  assert.ok(urls.length);
  for (const url of new Set(urls)) await request(base, url.replaceAll('&amp;', '&'));
}
const login = await request(admin, '/api/auth/login', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-forwarded-for': '223.5.5.5',
    'cf-ipcountry': 'CN',
    'cf-ipcity': 'Hangzhou',
  },
  body: JSON.stringify({ username: 'admin', password: process.env.SMOKE_ADMIN_PASSWORD || 'docker-smoke-password' }),
});
const cookie = login.headers.get('set-cookie')?.split(';')[0];
assert.ok(cookie);
const headers = { cookie, 'content-type': 'application/json' };
const expected = buildInfo();
const { current } = await (await request(admin, '/api/updates/versions', { headers })).json();
assert.equal(current.runtimeManaged, !process.env.SMOKE_WEB_URL);
const identities = [current, await (await request(admin, '/api/health')).json(), await (await request(web, '/api/health')).json()];
if (!process.env.SMOKE_WEB_URL) identities.push(await (await request('http://localhost:3458', '/healthz')).json());
for (const info of identities) {
  assert.equal(info.version, expected.version);
  assert.equal(info.commit, expected.commit);
}
const { projects } = await (await request(admin, '/api/projects', { headers })).json();
const project = projects.find((item) => item.key === 'demo-project');
assert.ok(project);
const release = await (await request(admin, '/api/releases', {
  method: 'POST', headers, body: JSON.stringify({ project_id: project.id, tag: 'docker-smoke' }),
}, 201)).json();
const asset = await (await request(admin, `/api/releases/${release.id}`, {
  method: 'POST', headers: { cookie, 'content-type': 'application/octet-stream', 'x-file-name': 'smoke.txt' }, body: 'docker-upload-smoke',
}, 201)).json();
const localUrl = asset.browser_download_url;
assert.match(localUrl, /^local:\/\/\d+\/[a-f0-9]+\.txt$/);
const relative = localUrl.slice('local://'.length);
assert.equal(readFileSync(path.join(process.env.CNCOPY_DATA_DIR, 'uploads', relative), 'utf8'), 'docker-upload-smoke');
writeFileSync(path.join(path.dirname(process.env.CNCOPY_DATA_DIR), 'upload-path.txt'), relative);
const { sites } = await (await request(admin, '/api/sites', { headers })).json();
const site = sites.find((item) => item.domain === 'demo.example.cn');
content.home.heroTitle = 'Docker shared content smoke';
const editor = await (await request(admin, `/api/sites/${site.id}/content?mode=editor`, { headers })).json();
const draft = await (await request(admin, `/api/sites/${site.id}/content`, { method: 'PUT', headers, body: JSON.stringify({ content, version: editor.version }) })).json();
const beforePublish = await (await request(web, '/', { headers: { host: 'demo.example.cn' } })).text();
assert.ok(!beforePublish.includes(content.home.heroTitle), 'Draft must not be visible to visitors');
await request(admin, `/api/sites/${site.id}/content`, { method: 'POST', headers, body: JSON.stringify({ action: 'publish', version: draft.version, revision_id: draft.draftRevisionId }) });
assert.equal(JSON.parse(readFileSync(contentFile, 'utf8')).home.heroTitle, content.home.heroTitle);
const updatedHome = await (await request(web, '/', { headers: { host: 'demo.example.cn' } })).text();
assert.ok(updatedHome.includes(content.home.heroTitle), 'Web must see the content updated by Admin');
const loginLogs = await (await request(admin, '/api/login-logs', { headers })).json();
assert.match(JSON.stringify(loginLogs), /CN|中国|China/, 'GeoIP header or optional ip2region must populate login address');
console.log('Docker HTTP smoke passed.');
