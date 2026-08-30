import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexNowSubmitUrl, indexNowKeyLocation, indexNowHost, baiduPushUrl, canonicalUrl, siteSitemap } from './index.js';

test('indexNowSubmitUrl 构造正确', () => {
  const u = indexNowSubmitUrl('abc123', 'https://example.cn/releases/v1.0');
  assert.ok(u.startsWith('https://api.indexnow.org/indexnow?'));
  assert.ok(u.includes('url=https%3A%2F%2Fexample.cn%2Freleases%2Fv1.0'));
  assert.ok(u.includes('key=abc123'));
});

test('indexNowKeyLocation 构造正确', () => {
  assert.equal(indexNowKeyLocation('example.cn', 'abc123'), 'https://example.cn/abc123.txt');
});

test('indexNowHost 归一化', () => {
  assert.equal(indexNowHost('example.cn/'), 'https://example.cn');
});

test('baiduPushUrl 编码 token 与 site', () => {
  const u = baiduPushUrl('example.cn', 't oken');
  assert.ok(u.includes('site=example.cn'));
  assert.ok(u.includes('token=t%20oken'));
});

test('canonicalUrl 拼装', () => {
  assert.equal(canonicalUrl('example.cn', '/'), 'https://example.cn/');
  assert.equal(canonicalUrl('example.cn', 'download'), 'https://example.cn/download');
});

test('siteSitemap 含静态路径与 release 路径', () => {
  const xml = siteSitemap('example.cn', [{ loc: 'https://example.cn/releases/v1.0' }]);
  assert.ok(xml.includes('https://example.cn/'));
  assert.ok(xml.includes('https://example.cn/download'));
  assert.ok(xml.includes('https://example.cn/releases/v1.0'));
});