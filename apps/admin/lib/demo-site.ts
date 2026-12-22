import { DEMO_SITE_NAME, shouldServeDemoSite } from '@cncopy/db';
import { getPool } from './db';

// 内置站没有数据库记录，独立返回，避免被选中参与正式站点的批量操作。
export function getActiveDemoSite() {
  return shouldServeDemoSite(getPool()) ? { name: DEMO_SITE_NAME } : null;
}
