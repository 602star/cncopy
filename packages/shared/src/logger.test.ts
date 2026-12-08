import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  createLogger,
  redactString,
  redactValue,
  registerLogSink,
  serializeError,
  type LogEntry,
} from './logger';

describe('logger redaction & sink', () => {
  it('redacts sensitive object keys, bearer tokens, and URL query secrets', () => {
    const out = redactValue({
      password: 'my-secret-password',
      nested: {
        authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.abcdef',
        barkKey: 'abc123',
        bark_key: 'abc123',
        safe: 'hello',
      },
      url: 'https://example.com/download?token=secret123&file=app.dmg',
    }) as Record<string, unknown>;

    assert.equal(out.password, '[REDACTED]');
    const nested = out.nested as Record<string, unknown>;
    assert.equal(nested.authorization, '[REDACTED]');
    assert.equal(nested.bark_key, '[REDACTED]');
    assert.equal(nested.safe, 'hello');
    assert.equal(out.url, 'https://example.com/download?token=%5BREDACTED%5D&file=app.dmg');
    assert.equal(
      redactString('Header: Bearer abcdefgh12345678'),
      'Header: Bearer [REDACTED]',
    );
  });

  it('handles circular references and serializes Error safely', () => {
    const circ: Record<string, unknown> = { a: 1 };
    circ.self = circ;
    const cleaned = redactValue(circ) as Record<string, unknown>;
    assert.equal(cleaned.self, '[Circular]');

    const err = new Error('failed with Bearer secret12345678');
    const serialized = serializeError(err);
    assert.equal(serialized.name, 'Error');
    assert.equal(serialized.message, 'failed with Bearer [REDACTED]');
  });

  it('forwards only warn/error redacted entries to registered LogSink', () => {
    const captured: LogEntry[] = [];
    registerLogSink((entry) => captured.push(entry));
    try {
      const log = createLogger('test-svc');
      log.info('normal info', { token: 'secret' });
      log.warn('warn event', { password: 'p1', request_id: 'req_123' });
      log.error('err event', { cookie: 'c1' });
    } finally {
      registerLogSink(null);
    }

    assert.equal(captured.length, 2);
    assert.equal(captured[0]!.level, 'warn');
    assert.equal(captured[0]!.context.password, '[REDACTED]');
    assert.equal(captured[0]!.context.request_id, 'req_123');
    assert.equal(captured[1]!.level, 'error');
    assert.equal(captured[1]!.context.cookie, '[REDACTED]');
  });
});
