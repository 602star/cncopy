import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { eq } from 'drizzle-orm';
import {
  createDb,
  createPool,
  findAdClickTarget,
  recordAdEvent,
  resolveAdForSlot,
  resolveAdForViewable,
} from './index';
import { adCampaigns, adEvents, adPlacements, adSlots, sites, projects } from './schema';

/**
 * M9 运行时验收(广告投放/事件/跨租户隔离)。
 * 用法: pnpm --filter @cncopy/db verify:m9
 * 自包含:内存 SQLite + 全量 migration。
 */

let failures = 0;
function check(name: string, cond: boolean, detail = ''): void {
  console.log(`  [${cond ? 'ok' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

async function main(): Promise<void> {
  const pool = createPool(':memory:');
  const db = createDb(pool);
  const migrationsFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');
  migrate(db, { migrationsFolder });

  const proj = await db.insert(projects).values({ key: 'm9', name: 'M9' }).returning().get();
  const siteA = await db.insert(sites).values({ project_id: proj.id, domain: 'a.example.cn', status: 'ACTIVE' }).returning().get();
  const siteB = await db.insert(sites).values({ project_id: proj.id, domain: 'b.example.cn', status: 'ACTIVE' }).returning().get();

  await db.insert(adSlots).values({ slot_key: 'FOOTER_PROMO', name: 'Footer Promo', reserved_height: 90 }).run();
  const campaign = await db
    .insert(adCampaigns)
    .values({
      name: 'Promo A',
      type: 'internal',
      target_url: 'https://example.com/promo',
      creative: { image_url: 'https://cdn.example.com/a.png', alt: 'Promo' },
      priority: 10,
    })
    .returning()
    .get();
  const placement = await db
    .insert(adPlacements)
    .values({ campaign_id: campaign.id, site_id: siteA.id, slot_key: 'FOOTER_PROMO' })
    .returning()
    .get();

  // 1. 正常解析
  const ad = await resolveAdForSlot(db, siteA.id, 'FOOTER_PROMO');
  check('resolve ad for slot', ad !== null && ad.campaignId === campaign.id && ad.imageUrl === 'https://cdn.example.com/a.png', JSON.stringify(ad));

  // 2. 跨租户:siteB 无投放
  const adB = await resolveAdForSlot(db, siteB.id, 'FOOTER_PROMO');
  check('cross-site no ad', adB === null, JSON.stringify(adB));

  // 3. 点击目标解析(按 site + placement 作用域)
  const click = await findAdClickTarget(db, siteA.id, placement.id);
  check('click target resolves', click !== null && click.targetUrl === 'https://example.com/promo', JSON.stringify(click));
  const clickCross = await findAdClickTarget(db, siteB.id, placement.id);
  check('click target cross-site rejected', clickCross === null, JSON.stringify(clickCross));

  // 4. 事件记录 + 语义区分(rendered / click / viewable)
  await recordAdEvent(db, { siteId: siteA.id, campaignId: campaign.id, placementId: placement.id, slotKey: 'FOOTER_PROMO', eventType: 'rendered' });
  await recordAdEvent(db, { siteId: siteA.id, campaignId: campaign.id, placementId: placement.id, slotKey: 'FOOTER_PROMO', eventType: 'click' });
  await recordAdEvent(db, { siteId: siteA.id, campaignId: campaign.id, placementId: placement.id, slotKey: 'FOOTER_PROMO', eventType: 'viewable' });
  const events = await db.select().from(adEvents).where(eq(adEvents.campaign_id, campaign.id));
  check('ad events recorded', events.length === 3, `n=${events.length}`);
  check('event types distinct', new Set(events.map((e) => e.event_type)).size === 3);

  // 4b. viewable 解析(按 site + placement 作用域,不要求 target_url 非空)
  const viewable = await resolveAdForViewable(db, siteA.id, placement.id);
  check('viewable target resolves', viewable !== null && viewable.campaignId === campaign.id && viewable.slotKey === 'FOOTER_PROMO', JSON.stringify(viewable));
  const viewableCross = await resolveAdForViewable(db, siteB.id, placement.id);
  check('viewable target cross-site rejected', viewableCross === null, JSON.stringify(viewableCross));
  const viewableMissing = await resolveAdForViewable(db, siteA.id, 999999);
  check('viewable target invalid placement rejected', viewableMissing === null, JSON.stringify(viewableMissing));

  // 5. 禁用 campaign 后不再解析
  await db.update(adCampaigns).set({ enabled: false }).where(eq(adCampaigns.id, campaign.id));
  const adDisabled = await resolveAdForSlot(db, siteA.id, 'FOOTER_PROMO');
  check('disabled campaign not served', adDisabled === null, JSON.stringify(adDisabled));

  // 6. weight 轮播:同优先级两 campaign(weight 1 vs 9),注入随机源验证加权
  await db.insert(adSlots).values({ slot_key: 'DOWNLOAD_TOP', name: 'Download Top', reserved_height: 120 }).run();
  const cLow = await db.insert(adCampaigns).values({ name: 'Low', type: 'internal', creative: { image_url: 'https://cdn.example.com/low.png' }, priority: 5, weight: 1 }).returning().get();
  const cHigh = await db.insert(adCampaigns).values({ name: 'High', type: 'internal', creative: { image_url: 'https://cdn.example.com/high.png' }, priority: 5, weight: 9 }).returning().get();
  await db.insert(adPlacements).values({ campaign_id: cLow.id, site_id: siteA.id, slot_key: 'DOWNLOAD_TOP' }).run();
  await db.insert(adPlacements).values({ campaign_id: cHigh.id, site_id: siteA.id, slot_key: 'DOWNLOAD_TOP' }).run();
  const wLow = await resolveAdForSlot(db, siteA.id, 'DOWNLOAD_TOP', { random: () => 0 });
  const wHigh = await resolveAdForSlot(db, siteA.id, 'DOWNLOAD_TOP', { random: () => 0.99 });
  check('weighted rotation picks low weight at r=0', wLow !== null && wLow.campaignId === cLow.id, JSON.stringify(wLow));
  check('weighted rotation picks high weight at r~1', wHigh !== null && wHigh.campaignId === cHigh.id, JSON.stringify(wHigh));

  // 7. device_rule:mobile 只服务移动端
  await db.insert(adSlots).values({ slot_key: 'RELEASE_SIDEBAR', name: 'Sidebar', reserved_height: 250 }).run();
  const cDevice = await db.insert(adCampaigns).values({ name: 'Device', type: 'internal', creative: { image_url: 'https://cdn.example.com/d.png' }, priority: 0 }).returning().get();
  await db.insert(adPlacements).values({ campaign_id: cDevice.id, site_id: siteA.id, slot_key: 'RELEASE_SIDEBAR', device_rule: 'mobile' }).run();
  const devMobile = await resolveAdForSlot(db, siteA.id, 'RELEASE_SIDEBAR', { userAgent: 'Mozilla/5.0 (iPhone)' });
  const devDesktop = await resolveAdForSlot(db, siteA.id, 'RELEASE_SIDEBAR', { userAgent: 'Mozilla/5.0 (Windows NT 10.0)' });
  check('device_rule mobile serves mobile UA', devMobile !== null && devMobile.campaignId === cDevice.id, JSON.stringify(devMobile));
  check('device_rule mobile skips desktop UA', devDesktop === null, JSON.stringify(devDesktop));

  // 8. page_rule 路径匹配
  await db.insert(adSlots).values({ slot_key: 'HOME_BEFORE_DOWNLOAD', name: 'Home Before Download', reserved_height: 90 }).run();
  const cPage = await db.insert(adCampaigns).values({ name: 'Page', type: 'internal', creative: { image_url: 'https://cdn.example.com/p.png' }, priority: 0 }).returning().get();
  await db.insert(adPlacements).values({ campaign_id: cPage.id, site_id: siteA.id, slot_key: 'HOME_BEFORE_DOWNLOAD', page_rule: '/download' }).run();
  const pMatch = await resolveAdForSlot(db, siteA.id, 'HOME_BEFORE_DOWNLOAD', { path: '/download' });
  const pMiss = await resolveAdForSlot(db, siteA.id, 'HOME_BEFORE_DOWNLOAD', { path: '/' });
  check('page_rule match serves', pMatch !== null && pMatch.campaignId === cPage.id, JSON.stringify(pMatch));
  check('page_rule mismatch skips', pMiss === null, JSON.stringify(pMiss));

  // 9. slot 级开关 enabled=false 不投放
  await db.insert(adSlots).values({ slot_key: 'HOME_AFTER_HERO', name: 'Home After Hero', reserved_height: 90, enabled: false }).run();
  const cSlot = await db.insert(adCampaigns).values({ name: 'SlotOff', type: 'internal', creative: { image_url: 'https://cdn.example.com/s.png' }, priority: 0 }).returning().get();
  await db.insert(adPlacements).values({ campaign_id: cSlot.id, site_id: siteA.id, slot_key: 'HOME_AFTER_HERO' }).run();
  const slotOff = await resolveAdForSlot(db, siteA.id, 'HOME_AFTER_HERO');
  check('disabled slot not served', slotOff === null, JSON.stringify(slotOff));

  // 10. allowed_formats 白名单不含 image 时不投放
  await db.insert(adSlots).values({ slot_key: 'DOWNLOAD_AFTER_CHANNELS', name: 'After Channels', reserved_height: 90, allowed_formats: ['html'] }).run();
  const cFmt = await db.insert(adCampaigns).values({ name: 'Fmt', type: 'internal', creative: { image_url: 'https://cdn.example.com/f.png' }, priority: 0 }).returning().get();
  await db.insert(adPlacements).values({ campaign_id: cFmt.id, site_id: siteA.id, slot_key: 'DOWNLOAD_AFTER_CHANNELS' }).run();
  const fmtSkip = await resolveAdForSlot(db, siteA.id, 'DOWNLOAD_AFTER_CHANNELS');
  check('allowed_formats without image skips', fmtSkip === null, JSON.stringify(fmtSkip));

  console.log(failures === 0 ? '\nM9 acceptance: PASS' : `\nM9 acceptance: ${failures} FAILURE(S)`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
