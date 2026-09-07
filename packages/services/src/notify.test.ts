import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { meetsMinSeverity, buildAlertText, buildBarkUrl } from './notify';

describe('notify.meetsMinSeverity', () => {
  it('空 min 表示全部级别', () => {
    assert.equal(meetsMinSeverity('warning', ''), true);
    assert.equal(meetsMinSeverity('critical', ''), true);
    assert.equal(meetsMinSeverity('critical', null), true);
    assert.equal(meetsMinSeverity('critical', undefined), true);
  });

  it('warning 最低级别：warning 与 critical 都触发', () => {
    assert.equal(meetsMinSeverity('warning', 'warning'), true);
    assert.equal(meetsMinSeverity('critical', 'warning'), true);
  });

  it('critical 最低级别：仅 critical 触发', () => {
    assert.equal(meetsMinSeverity('warning', 'critical'), false);
    assert.equal(meetsMinSeverity('critical', 'critical'), true);
  });

  it('未知 min 值按全部处理（不误拦）', () => {
    assert.equal(meetsMinSeverity('warning', 'bogus'), true);
  });
});

describe('notify.buildAlertText', () => {
  it('拼接 summary 与 messages', () => {
    const text = buildAlertText({ summary: '标题', severity: 'warning', messages: ['a', 'b'] });
    assert.equal(text, '标题\n- a\n- b');
  });
});

describe('notify.buildBarkUrl', () => {
  it('去除 server 尾部斜杠后拼接 key', () => {
    assert.equal(buildBarkUrl('https://api.day.app', 'KEY'), 'https://api.day.app/KEY');
    assert.equal(buildBarkUrl('http://192.168.1.10:8080/', 'KEY'), 'http://192.168.1.10:8080/KEY');
  });
});
