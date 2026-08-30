import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLogger } from './logger';
import { PROJECT_STATUS_VALUES, RELEASE_STATUS_VALUES, HostType } from './enums';
import { ErrorCode } from './errors';

test('project status baseline matches §30', () => {
  assert.deepEqual(PROJECT_STATUS_VALUES, ['ACTIVE', 'DISABLED', 'ARCHIVED']);
});

test('release status includes REMOVED', () => {
  assert.ok(RELEASE_STATUS_VALUES.includes('REMOVED'));
});

test('host types are PRIMARY/ALIAS/DOWNLOAD', () => {
  assert.deepEqual([HostType.PRIMARY, HostType.ALIAS, HostType.DOWNLOAD], [
    'PRIMARY',
    'ALIAS',
    'DOWNLOAD',
  ]);
});

test('error codes are stable', () => {
  assert.equal(ErrorCode.TICKET_INVALID, 'TICKET_INVALID');
  assert.equal(ErrorCode.REDEEM_LIMIT_REACHED, 'REDEEM_LIMIT_REACHED');
});

test('logger emits a JSON line', () => {
  const lines: string[] = [];
  const original = console.log;
  console.log = (line: string) => {
    lines.push(line);
  };
  try {
    createLogger('test-svc').info('hello', { request_id: 'r1' });
  } finally {
    console.log = original;
  }

  assert.equal(lines.length, 1);
  const first = lines[0];
  assert.ok(first, 'expected one log line');
  const entry = JSON.parse(first) as Record<string, unknown>;
  assert.equal(entry.service, 'test-svc');
  assert.equal(entry.message, 'hello');
  assert.equal(entry.request_id, 'r1');
});
