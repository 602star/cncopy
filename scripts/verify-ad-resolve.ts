import 'dotenv/config';
import { createDb, createPool } from '@cncopy/db';
import { resolveSlot } from '../packages/services/src/index';

async function main() {
  const pool = createPool();
  const db = createDb(pool);
  try {
    const slots = [
      'HOME_AFTER_HERO',
      'HOME_BEFORE_DOWNLOAD',
      'DOWNLOAD_TOP',
      'DOWNLOAD_AFTER_CHANNELS',
      'RELEASE_AFTER_INFO',
      'RELEASE_SIDEBAR',
      'FOOTER_PROMO',
      'FOOTER_SPONSORS',
      'POPUP',
    ] as const;
    for (const key of slots) {
      const r = await resolveSlot(db, 1, key, { path: '/download', userAgent: 'Mozilla/5.0' });
      const n = r?.ads.length ?? 0;
      const img = r?.ads[0]?.imageUrl.slice(0, 60) ?? '';
      console.log(`${key.padEnd(26)} format=${(r?.format ?? '-').padEnd(10)} ads=${n} ${img}`);
    }
  } finally {
    pool.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
