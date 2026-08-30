import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateFields, req, pattern, int, positive } from './form-validation';

test('req — 必填校验', () => {
  const errors = validateFields({ name: '', email: 'a@b.c' }, [req('name', '名称'), req('email', '邮箱')]);
  assert.equal(errors.name, '名称不能为空');
  assert.equal(errors.email, undefined);
});

test('pattern — 正则校验(空值跳过)', () => {
  const errors = validateFields(
    { key: 'BAD KEY', empty: '' },
    [pattern('key', 'Key', /^[a-z0-9-]+$/, '只能小写字母数字连字符'), pattern('empty', 'E', /^[a-z]+$/, '')],
  );
  assert.ok(errors.key);
  assert.equal(errors.empty, undefined);
});

test('int / positive — 数值校验', () => {
  const errors = validateFields(
    { qty: 'abc', uses: '0', ok: '5' },
    [int('qty', '数量'), positive('uses', '次数'), positive('ok', 'OK')],
  );
  assert.equal(errors.qty, '数量必须是整数');
  assert.equal(errors.uses, '次数必须是正数');
  assert.equal(errors.ok, undefined);
});

test('validateFields — 布尔/数字值被强转字符串', () => {
  const errors = validateFields({ enabled: true, count: 3 }, [req('enabled', '开关'), req('count', '计数')]);
  assert.deepEqual(errors, {});
});
