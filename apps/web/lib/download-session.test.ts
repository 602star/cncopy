import { describe, it, expect, beforeEach } from 'vitest';
import { parseDownloadSession, readDownloadSession, storeDownloadSession, issuanceKey, clearIssuanceKeys } from './download-session';

describe('download recovery', () => {
  beforeEach(() => sessionStorage.clear());
  it('rejects expired or malformed stored credentials', () => {
    expect(parseDownloadSession('broken')).toBeNull();
    expect(parseDownloadSession(JSON.stringify({ ticket: 'x'.repeat(32), source: 'free', expiresAt: new Date(0).toISOString() }))).toBeNull();
    expect(parseDownloadSession(JSON.stringify({ ticket: 'https://evil', source: 'free', expiresAt: new Date(Date.now() + 60000).toISOString() }))).toBeNull();
  });
  it('restores only the corresponding asset and can clear its credential', () => {
    const session = { ticket: 'x'.repeat(32), source: 'redeem' as const, expiresAt: new Date(Date.now() + 60000).toISOString() };
    storeDownloadSession(1, session);
    expect(readDownloadSession(1)).toEqual(session);
    expect(readDownloadSession(2)).toBeNull();
    storeDownloadSession(1, null);
    expect(readDownloadSession(1)).toBeNull();
  });
  it('reuses pending request keys and rotates only on explicit reset', async () => {
    const first = await issuanceKey(1, 'redeem', 'secret-code');
    expect(await issuanceKey(1, 'redeem', 'secret-code')).toBe(first);
    expect(await issuanceKey(2, 'redeem', 'secret-code')).not.toBe(first);
    expect(JSON.stringify(sessionStorage)).not.toContain('secret-code');
    clearIssuanceKeys(1);
    expect(await issuanceKey(1, 'redeem', 'secret-code')).not.toBe(first);
  });
});
