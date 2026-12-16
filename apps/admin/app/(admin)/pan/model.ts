import {
  PAN_PROVIDER_LABELS,
  PAN_PROVIDER_VALUES,
  type DistributionStatus,
  type PanProvider,
} from '@cncopy/shared/enums';
import type { ProjectSummary } from '@/lib/project-classification';

export type Release = { id: number; tag: string };
export type PanProject = ProjectSummary & { release: Release | null };
export type Provider = Exclude<PanProvider, 'NONE'>;
export type Saved = (checks: number[], next?: boolean) => void;

export interface Distribution {
  revision: string;
  release: Release | null;
  uploaded: Release | null;
  confirmed_at: string | null;
  id: number;
  project_id: number | null;
  type: string;
  provider: PanProvider;
  url: string | null;
  access_code: string | null;
  status: DistributionStatus;
  sort_order: number;
  pan_health: 'healthy' | 'dead' | 'unknown' | null;
  verified_at: string | null;
  project_name: string | null;
}

export const statusLabel = {
  PENDING: '待上传',
  READY: '就绪',
  AUTH_REQUIRED: '需授权',
  INVALID: '已失效',
  DISABLED: '已禁用',
};
export const providers = PAN_PROVIDER_VALUES.filter((p) => p !== 'NONE').map((value) => ({
  value,
  label: PAN_PROVIDER_LABELS[value],
}));

export const ready = (d: Distribution) => d.status === 'READY' && d.pan_health !== 'dead';
export const problem = (d: Distribution) =>
  d.pan_health === 'dead' ||
  d.pan_health === 'unknown' ||
  d.status === 'INVALID' ||
  d.status === 'AUTH_REQUIRED';
export const needsUpdate = (d: Distribution) =>
  !!d.release &&
  d.release.id !== d.uploaded?.id &&
  d.pan_health !== 'dead' &&
  (d.status === 'READY' || d.status === 'AUTH_REQUIRED');
export const checkable = (d: Distribution) =>
  !!d.url && ['READY', 'AUTH_REQUIRED', 'INVALID'].includes(d.status);
export function unused(distributions: Distribution[], projectId: number) {
  const configured = new Set(
    distributions.filter((d) => d.project_id === projectId).map((d) => d.provider),
  );
  return providers.filter((p) => !configured.has(p.value));
}
