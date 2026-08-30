import { getAdForSlot, recordAdRendered } from '@/lib/ads';
import AdUnit from './AdUnit';

/**
 * 服务端广告位组件：按 site + slot_key 解析可用广告并渲染。
 * best-effort：广告解析失败或未配置时静默不渲染，不影响页面。
 */
export default async function AdSlot({
  siteId,
  slotKey,
}: {
  siteId: number;
  slotKey: string;
}) {
  let ad;
  try {
    ad = await getAdForSlot(siteId, slotKey);
    if (ad) void recordAdRendered(siteId, ad);
  } catch {
    ad = null;
  }
  return ad ? <AdUnit ad={ad} /> : null;
}