import { adSlots } from '@cncopy/db';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

/** 列出全部标准广告位定义(含高度/格式白名单/开关)。 */
export const GET = defineApi({
  handler: async ({ db }) => {
    const list = await db.select().from(adSlots).orderBy(adSlots.id);
    return ok({ slots: list });
  },
});
