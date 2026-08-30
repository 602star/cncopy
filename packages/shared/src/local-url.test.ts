import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLocalUrl,
  isLocalUrl,
  isSafeLocalFileName,
  parseLocalUrl,
} from './local-url';

test('buildLocalUrl 生成规范 local:// URL', () => {
  assert.equal(buildLocalUrl(7, 'abc123.zip'), 'local://7/abc123.zip');
});

test('parseLocalUrl 正常解析', () => {
  const parsed = parseLocalUrl('local://7/abc123.zip');
  assert.deepEqual(parsed, { projectId: 7, fileName: 'abc123.zip' });
});

test('parseLocalUrl 拒绝非法输入', () => {
  assert.equal(parseLocalUrl(null), null);
  assert.equal(parseLocalUrl(undefined), null);
  assert.equal(parseLocalUrl(''), null);
  assert.equal(parseLocalUrl('https://example.com/a.zip'), null);
  assert.equal(parseLocalUrl('local://'), null);
  assert.equal(parseLocalUrl('local:///abc'), null);
  assert.equal(parseLocalUrl('local://abc'), null); // 无斜杠
  assert.equal(parseLocalUrl('local://0/abc'), null); // projectId <= 0
  assert.equal(parseLocalUrl('local://-1/abc'), null);
  assert.equal(parseLocalUrl('local://7x/abc'), null); // 非纯数字
  assert.equal(parseLocalUrl('local://7/'), null); // 空文件名
  assert.equal(parseLocalUrl('local://7/a/b'), null); // 文件名含斜杠
  assert.equal(parseLocalUrl('local://7/..'), null);
});

test('parseLocalUrl 拒绝路径穿越/绝对路径', () => {
  assert.equal(parseLocalUrl('local://7/../etc/passwd'), null);
  assert.equal(parseLocalUrl('local://7/..\\..\\x'), null);
  assert.equal(parseLocalUrl('local://7/a\\b'), null); // 反斜杠视为分隔符
});

test('parseLocalUrl 允许安全的点号/百分号文件名', () => {
  assert.deepEqual(parseLocalUrl('local://7/.hidden'), { projectId: 7, fileName: '.hidden' });
  assert.deepEqual(parseLocalUrl('local://7/..%2f..%2fx'), { projectId: 7, fileName: '..%2f..%2fx' });
});

test('isSafeLocalFileName 校验', () => {
  assert.equal(isSafeLocalFileName('abc123.zip'), true);
  assert.equal(isSafeLocalFileName('a.b.c'), true);
  assert.equal(isSafeLocalFileName('.'), false);
  assert.equal(isSafeLocalFileName('..'), false);
  assert.equal(isSafeLocalFileName(''), false);
  assert.equal(isSafeLocalFileName(' '), false);
  assert.equal(isSafeLocalFileName('a/b'), false);
  assert.equal(isSafeLocalFileName('a\\b'), false);
  assert.equal(isSafeLocalFileName('a\nb'), false);
});

test('isLocalUrl 快速判断', () => {
  assert.equal(isLocalUrl('local://7/x'), true);
  assert.equal(isLocalUrl('https://example.com'), false);
  assert.equal(isLocalUrl(null), false);
});
