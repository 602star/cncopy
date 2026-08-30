/**
 * 站点级 SEO 配置单一实现：统一 re-export `@cncopy/site-config` 包，
 * 避免 web 侧维护第二份品牌/描述/爬虫开关逻辑造成漂移。
 */
export { seoConfigFor, brandOf, descriptionOf } from '@cncopy/site-config';
export type { SiteSeoConfig } from '@cncopy/site-config';