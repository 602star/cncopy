import 'dotenv/config';
import { createDb, createPool } from '../src/client';
import { adCampaigns, adPlacements, adEvents } from '../src/schema';

/**
 * 临时样例：为 demo 站点(演示项目中文站)注入广告活动 + 投放，
 * 用于验证广告解析重构(weight 轮播 / device 规则 / page 规则)的实际渲染。
 * 幂等：先清空已有的广告活动/投放/事件(仅 demo 数据)，再写入。
 */

const IMG = (w: number, h: number, label: string): string =>
  `https://placehold.co/${w}x${h}/2563eb/ffffff/png?text=${encodeURIComponent(label)}`;

interface DemoCampaign {
  name: string;
  slot_key: string;
  weight: number;
  imageLabel: string;
  size: [number, number];
  alt: string;
  target: string;
  device_rule?: string;
  page_rule?: string;
}

const DEMO: DemoCampaign[] = [
  {
    name: '首页-Hero 下方',
    slot_key: 'HOME_AFTER_HERO',
    weight: 1,
    imageLabel: 'Home Hero Banner',
    size: [728, 90],
    alt: '首页 Hero 下方推广',
    target: 'https://example.com/home-hero',
  },
  {
    name: '首页-下载区上方',
    slot_key: 'HOME_BEFORE_DOWNLOAD',
    weight: 1,
    imageLabel: 'Home Before Download',
    size: [728, 90],
    alt: '首页下载区上方合作',
    target: 'https://example.com/home-before-download',
  },
  {
    name: '下载页-顶部(低权重)',
    slot_key: 'DOWNLOAD_TOP',
    weight: 1,
    imageLabel: 'Download Top LOW',
    size: [728, 90],
    alt: '下载页顶部广告(低权重)',
    target: 'https://example.com/download-top-low',
  },
  {
    name: '下载页-顶部(高权重)',
    slot_key: 'DOWNLOAD_TOP',
    weight: 4,
    imageLabel: 'Download Top HIGH',
    size: [728, 90],
    alt: '下载页顶部广告(高权重)',
    target: 'https://example.com/download-top-high',
  },
  {
    name: '下载页-渠道下方',
    slot_key: 'DOWNLOAD_AFTER_CHANNELS',
    weight: 1,
    imageLabel: 'Download After Channels',
    size: [728, 90],
    alt: '下载渠道下方引流',
    target: 'https://example.com/download-after-channels',
  },
  {
    name: '发布页-信息下方',
    slot_key: 'RELEASE_AFTER_INFO',
    weight: 1,
    imageLabel: 'Release After Info',
    size: [728, 90],
    alt: '发布信息下方推广',
    target: 'https://example.com/release-after-info',
  },
  {
    name: '发布页-侧栏(仅桌面)',
    slot_key: 'RELEASE_SIDEBAR',
    weight: 1,
    imageLabel: 'Release Sidebar',
    size: [300, 250],
    alt: '发布侧栏推广(仅桌面)',
    target: 'https://example.com/release-sidebar',
    device_rule: 'desktop',
  },
  {
    name: '页脚-全站',
    slot_key: 'FOOTER_PROMO',
    weight: 1,
    imageLabel: 'Footer Promo (all pages)',
    size: [728, 90],
    alt: '页脚推广(全站)',
    target: 'https://example.com/footer-all',
  },
  {
    name: '页脚-仅下载页',
    slot_key: 'FOOTER_PROMO',
    weight: 5,
    imageLabel: 'Footer Promo (download only)',
    size: [728, 90],
    alt: '页脚推广(仅下载页)',
    target: 'https://example.com/footer-download',
    page_rule: '/download',
  },
  // ---- 赞助商墙(FOOTER_SPONSORS,多个 logo 网格) ----
  {
    name: '赞助商-云厂商 A',
    slot_key: 'FOOTER_SPONSORS',
    weight: 1,
    imageLabel: 'Cloud Provider A',
    size: [240, 60],
    alt: '云厂商 A',
    target: 'https://example.com/sponsor-a',
  },
  {
    name: '赞助商-开源基金会 B',
    slot_key: 'FOOTER_SPONSORS',
    weight: 1,
    imageLabel: 'Open Source Foundation B',
    size: [240, 60],
    alt: '开源基金会 B',
    target: 'https://example.com/sponsor-b',
  },
  {
    name: '赞助商-CDN 服务商 C',
    slot_key: 'FOOTER_SPONSORS',
    weight: 1,
    imageLabel: 'CDN Provider C',
    size: [240, 60],
    alt: 'CDN 服务商 C',
    target: 'https://example.com/sponsor-c',
  },
  {
    name: '赞助商-安全审计 D',
    slot_key: 'FOOTER_SPONSORS',
    weight: 1,
    imageLabel: 'Security Audit D',
    size: [240, 60],
    alt: '安全审计 D',
    target: 'https://example.com/sponsor-d',
  },
  // ---- 弹窗(POPUP,单广告,仅桌面) ----
  {
    name: '弹窗-版本更新通知',
    slot_key: 'POPUP',
    weight: 1,
    imageLabel: 'v2.0 Now Available',
    size: [400, 300],
    alt: 'v2.0 现已发布',
    target: 'https://example.com/popup-v2',
    device_rule: 'desktop',
  },
  // ---- 侧栏竖版补充(RELEASE_SIDEBAR 已有 1 个,再补 2 个展示竖排) ----
  {
    name: '发布页-侧栏 2(仅桌面)',
    slot_key: 'RELEASE_SIDEBAR',
    weight: 1,
    imageLabel: 'Release Sidebar 2',
    size: [300, 250],
    alt: '发布侧栏推广 2(仅桌面)',
    target: 'https://example.com/release-sidebar-2',
    device_rule: 'desktop',
  },
  {
    name: '发布页-侧栏 3(仅桌面)',
    slot_key: 'RELEASE_SIDEBAR',
    weight: 1,
    imageLabel: 'Release Sidebar 3',
    size: [300, 250],
    alt: '发布侧栏推广 3(仅桌面)',
    target: 'https://example.com/release-sidebar-3',
    device_rule: 'desktop',
  },
];

async function main(): Promise<void> {
  const pool = createPool();
  const db = createDb(pool);
  try {
    // 清空 demo 广告数据(避免重复)。
    await db.delete(adEvents).run();
    await db.delete(adPlacements).run();
    await db.delete(adCampaigns).run();

    const created: Array<{ id: number; name: string }> = [];
    for (const d of DEMO) {
      const row = db
        .insert(adCampaigns)
        .values({
          name: d.name,
          type: 'internal',
          target_url: d.target,
          creative: { image_url: IMG(d.size[0], d.size[1], d.imageLabel), alt: d.alt },
          priority: 0,
          weight: d.weight,
          enabled: true,
        })
        .returning({ id: adCampaigns.id, name: adCampaigns.name })
        .get();
      if (!row) throw new Error(`insert campaign failed: ${d.name}`);
      created.push(row);

      db.insert(adPlacements)
        .values({
          campaign_id: row.id,
          site_id: 1, // demo.example.cn
          slot_key: d.slot_key,
          page_rule: d.page_rule ?? null,
          device_rule: d.device_rule ?? null,
        })
        .run();
    }

    const placements = db.select().from(adPlacements).all();
    console.log(
      JSON.stringify({
        event: 'ads_demo_seeded',
        campaign_count: created.length,
        placement_count: placements.length,
      }),
    );
  } finally {
    pool.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
