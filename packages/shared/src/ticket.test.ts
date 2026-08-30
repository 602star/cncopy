import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_MAX_REQUESTS,
  TICKET_TTL_MS,
  generateTicketToken,
  hashTicketToken,
  isTicketExpired,
  ticketExpiresAt,
} from './ticket';

test('generateTicketToken: unique, base64url, high entropy', () => {
  const a = generateTicketToken();
  const b = generateTicketToken();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]+$/);
  assert.ok(a.length >= 32);
});

test('hashTicketToken: deterministic, differs by secret', () => {
  const token = 'tok';
  assert.equal(hashTicketToken('s1', token), hashTicketToken('s1', token));
  assert.notEqual(hashTicketToken('s1', token), hashTicketToken('s2', token));
  assert.match(hashTicketToken('s1', token), /^[0-9a-f]{64}$/);
});

test('ticket TTL constants', () => {
  assert.equal(TICKET_TTL_MS, 10 * 60 * 1000);
  assert.equal(DEFAULT_MAX_REQUESTS, 16);
});

test('isTicketExpired / ticketExpiresAt', () => {
  const now = new Date('2026-08-16T00:00:00Z');
  const exp = ticketExpiresAt(now);
  assert.equal(exp.getTime(), now.getTime() + TICKET_TTL_MS);
  assert.equal(isTicketExpired(exp, now), false);
  assert.equal(isTicketExpired(exp, new Date(exp.getTime() + 1)), true);
});
