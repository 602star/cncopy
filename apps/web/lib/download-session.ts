export interface DownloadSession {
  ticket: string; expiresAt: string; source: 'free' | 'redeem';
}
export function sessionKey(assetId: number) { return `cncopy:download:${assetId}`; }
export function parseDownloadSession(raw: string | null, now = Date.now()): DownloadSession | null {
  try {
    const value = JSON.parse(raw ?? 'null');
    if (!value || typeof value.ticket !== 'string' || !/^[A-Za-z0-9_-]{20,512}$/.test(value.ticket) ||
      !['free', 'redeem'].includes(value.source) || typeof value.expiresAt !== 'string' ||
      !Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) <= now) return null;
    return value;
  } catch { return null; }
}
export function storeDownloadSession(assetId: number, session: DownloadSession | null) {
  try {
    if (session) sessionStorage.setItem(sessionKey(assetId), JSON.stringify(session));
    else sessionStorage.removeItem(sessionKey(assetId));
  } catch { /* 浏览器禁用存储时仍可直接下载 */ }
}
export function readDownloadSession(assetId: number) {
  try { return parseDownloadSession(sessionStorage.getItem(sessionKey(assetId))); }
  catch { return null; }
}

/** 仅保存随机幂等键和请求摘要，不保存用户输入的兑换码。 */
export async function issuanceKey(assetId: number, source: string, code = '') {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code.trim().toUpperCase()));
  const binding = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  const key = `cncopy:issue:${assetId}:${source}:${binding}`;
  let value: string | null = null;
  try { value = sessionStorage.getItem(key); } catch { /* 存储不可用 */ }
  if (!value) {
    value = crypto.randomUUID();
    try { sessionStorage.setItem(key, value); } catch { /* 存储不可用 */ }
  }
  return value;
}
export function clearIssuanceKeys(assetId: number) {
  try {
    const prefix = `cncopy:issue:${assetId}:`;
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(prefix)) sessionStorage.removeItem(key);
  } catch { /* 存储不可用 */ }
}
