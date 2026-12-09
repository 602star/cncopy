import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const CONVERSION_COOKIE = 'cncopy_flow';
export const CONVERSION_SESSION_SECONDS = 30 * 60;
const signature = (secret: string, value: string) =>
  createHmac('sha256', secret).update(`conversion-session:${value}`).digest('hex');
export function createConversionSession(secret: string, now = Date.now()) {
  const value = `${randomBytes(16).toString('hex')}.${Math.floor(now / 1000)}`;
  return `${value}.${signature(secret, value)}`;
}
export function conversionSessionHash(
  secret: string,
  raw: string | null,
  siteId: number,
  now = Date.now(),
): string | null {
  if (!raw || !/^[a-f0-9]{32}\.\d{10}\.[a-f0-9]{64}$/.test(raw)) return null;
  const [id, issued, sig] = raw.split('.');
  const age = Math.floor(now / 1000) - Number(issued);
  if (age < 0 || age >= CONVERSION_SESSION_SECONDS) return null;
  const expected = signature(secret, `${id}.${issued}`);
  if (!timingSafeEqual(Buffer.from(sig!), Buffer.from(expected))) return null;
  return createHmac('sha256', secret)
    .update(`conversion-visitor:${siteId}:${id}:${issued}`)
    .digest('hex');
}
export function conversionCookie(request: Request): string | null {
  return (
    request.headers
      .get('cookie')
      ?.split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${CONVERSION_COOKIE}=`))
      ?.slice(CONVERSION_COOKIE.length + 1) ?? null
  );
}
