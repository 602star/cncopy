import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';

export const runtime = 'nodejs';

export async function GET(request: Request): Promise<NextResponse> {
  const authenticated = await isAuthenticated(request);
  return NextResponse.json({ authenticated });
}
