import { NextRequest } from 'next/server';
import { createDb } from '@cncopy/db';
import { findMember } from '@cncopy/services';
import { getPool } from './db';

export const MEMBER_COOKIE = 'cncopy_member';
export function memberCookie(request: Request) {
  return new NextRequest(request.url, { headers: request.headers }).cookies.get(MEMBER_COOKIE)
    ?.value;
}
export function requestMember(request: Request, siteId: number) {
  const session = memberCookie(request);
  return session ? findMember(createDb(getPool()), siteId, session) : null;
}
export function sameSitePost(request: Request) {
  try {
    const origin = new URL(request.headers.get('origin') ?? '');
    return (
      origin.host === request.headers.get('host') &&
      (origin.protocol === 'https:' ||
        (process.env.NODE_ENV !== 'production' && origin.protocol === 'http:')) &&
      request.headers.get('content-type')?.split(';')[0]?.trim() === 'application/json'
    );
  } catch {
    return false;
  }
}
