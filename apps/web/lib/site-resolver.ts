import { createDb } from '@cncopy/db';
import { systemHostnames } from '@cncopy/config';
import { createSiteResolver } from '@cncopy/site-resolver';
import { getPool } from './db';

/**
 * Web 进程的站点解析装配点。
 *
 * 权威实现位于 @cncopy/site-resolver(web/admin 共用);
 * 此处仅注入本进程的连接池与平台级 Host(admin/analytics)。
 */

export const { resolveSiteByHost, resolveSiteById, getCacheSize } = createSiteResolver({
  getDb: () => createDb(getPool()),
  // 同一长连接的 data_version 在其他连接提交后变化，覆盖后台改绑、禁用、导入及旧域名的负缓存。
  revision: () => getPool().pragma('data_version', { simple: true }) as number,
  systemHostnames: systemHostnames(),
});

export type { SiteResolution } from '@cncopy/site-resolver';
