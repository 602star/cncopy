// @generated 由 scripts/codegen-contracts.mjs 生成，请勿手改。
// 单一事实源：contracts/enums.json

export const TicketStatus = {
  ACTIVE: 'ACTIVE',
  EXPIRED: 'EXPIRED',
  REVOKED: 'REVOKED',
} as const;
export type TicketStatus = (typeof TicketStatus)[keyof typeof TicketStatus];

export const HostType = {
  PRIMARY: 'PRIMARY',
  ALIAS: 'ALIAS',
  DOWNLOAD: 'DOWNLOAD',
} as const;
export type HostType = (typeof HostType)[keyof typeof HostType];
export const HOST_TYPE_VALUES = Object.values(HostType);

export const DistributionType = {
  GITHUB: 'GITHUB',
  PAN: 'PAN',
  DIRECT: 'DIRECT',
  UPLOAD: 'UPLOAD',
} as const;
export type DistributionType = (typeof DistributionType)[keyof typeof DistributionType];

export const ReleaseStatus = {
  ACTIVE: 'ACTIVE',
  PRERELEASE: 'PRERELEASE',
  DRAFT: 'DRAFT',
  SUSPECTED_REMOVED: 'SUSPECTED_REMOVED',
  REMOVED: 'REMOVED',
  ARCHIVED: 'ARCHIVED',
} as const;
export type ReleaseStatus = (typeof ReleaseStatus)[keyof typeof ReleaseStatus];
export const RELEASE_STATUS_VALUES = Object.values(ReleaseStatus);

export const CacheStatus = {
  MISS: 'MISS',
  FETCHING: 'FETCHING',
  PARTIAL: 'PARTIAL',
  READY: 'READY',
  EXPIRED: 'EXPIRED',
  INVALID: 'INVALID',
} as const;
export type CacheStatus = (typeof CacheStatus)[keyof typeof CacheStatus];

export const SiteStatus = {
  DRAFT: 'DRAFT',
  ACTIVE: 'ACTIVE',
  DISABLED: 'DISABLED',
} as const;
export type SiteStatus = (typeof SiteStatus)[keyof typeof SiteStatus];
export const SITE_STATUS_VALUES = Object.values(SiteStatus);
