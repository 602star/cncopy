import { defineApi } from '@/lib/api';
import { writePan } from '@/lib/pan-write';
export const POST = defineApi({ handler: (ctx) => writePan(ctx, 'batch') });
