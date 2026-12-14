import { headers } from 'next/headers';
import { getSlot, recordAdRendered } from '@/lib/ads';
import AdUnit from './AdUnit';
import AdSponsors from './AdSponsors';
import CappedSlot from './CappedSlot';

/**
 * 服务端广告位组件:按 site + slot_key 解析广告位(含形态 format)并分派渲染。
 * best-effort:解析失败或未配置时静默不渲染,不影响页面。
 *
 * 形态分派:
 *   - banner → 单个横向横幅(AdUnit);
 *   - skyscraper → 侧栏竖版,多个竖排;
 *   - sponsors → 赞助商墙(logo 网格);
 *   - popup → 弹窗(客户端延时 + 频控)。
 *
 * 弹窗及限频活动等客户端确认投放后再记录曝光。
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
  let slot;
  try {
    const h = await headers();
    const userAgent = h.get('user-agent') ?? '';
    slot = await getSlot(siteId, slotKey, { path, userAgent });
  } catch {
    slot = null;
  }

  if (!slot || slot.ads.length === 0) return null;

  if (slot.format === 'popup' || slot.ads.some(ad => ad.frequencyCap)) {
    return <CappedSlot key={JSON.stringify(slot)} slot={slot} siteId={siteId} />;
  }
  for (const ad of slot.ads) void recordAdRendered(siteId, ad);

  switch (slot.format) {
    case 'sponsors':
      return <AdSponsors ads={slot.ads} />;
    case 'skyscraper':
      return (
        <div className="flex flex-col gap-4">
          {slot.ads.map((ad) => (
            <AdUnit key={ad.placementId} ad={ad} />
          ))}
        </div>
      );
    case 'banner':
    default:
      return <AdUnit ad={slot.ads[0]!} />;
  }
}
