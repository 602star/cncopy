import { headers } from 'next/headers';
import { getAdForSlot, recordAdRendered } from '@/lib/ads';
import AdUnit from './AdUnit';

/**
 * 服务端广告位组件：按 site + slot_key 解析可用广告并渲染。
 * best-effort：广告解析失败或未配置时静默不渲染，不影响页面。
 *
 * 透传请求上下文（User-Agent / 路径）供 device_rule / page_rule 匹配。
 */
export default async function AdSlot({
  siteId,
  slotKey,
  path,
}: {
  siteId: number;
  slotKey: string;
  /** 当前页面路径(不含 query),供 page_rule 匹配;缺省则不匹配具体路径规则。 */
  path?: string;
}) {
  let ad;
  try {
    const h = await headers();
    const userAgent = h.get('user-agent') ?? '';
    ad = await getAdForSlot(siteId, slotKey, { path, userAgent });
    if (ad) void recordAdRendered(siteId, ad);
  } catch {
    ad = null;
  }
  return ad ? <AdUnit ad={ad} /> : null;
}
