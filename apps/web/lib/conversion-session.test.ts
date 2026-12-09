// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  createConversionSession,
  conversionSessionHash,
  CONVERSION_SESSION_SECONDS,
} from './conversion-session';

describe('anonymous conversion sessions', () => {
  it('checks signature, expiry and site scope without storing raw identity', () => {
    const now = Date.parse('2026-12-09T04:00:00Z');
    const cookie = createConversionSession('secret', now);
    const first = conversionSessionHash('secret', cookie, 1, now);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(conversionSessionHash('secret', cookie, 1, now + 1000)).toBe(first);
    expect(conversionSessionHash('secret', cookie, 2, now)).not.toBe(first);
    expect(conversionSessionHash('wrong', cookie, 1, now)).toBeNull();
    expect(
      conversionSessionHash('secret', cookie, 1, now + CONVERSION_SESSION_SECONDS * 1000),
    ).toBeNull();
    expect(conversionSessionHash('secret', `${cookie}x`, 1, now)).toBeNull();
    expect(conversionSessionHash('secret', cookie, 1, now - 1000)).toBeNull();
  });
});
