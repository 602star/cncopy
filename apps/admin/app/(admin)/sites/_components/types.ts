'use client';

import type { ProjectSummary } from '@/lib/project-classification';
import type { SiteTheme } from '@cncopy/ui/theme';

/** 站点列表项(与 /api/sites 返回对齐)。 */
export interface Site {
  id: number;
  project_id: number;
  domain: string;
  www_domain: string | null;
  download_domain: string | null;
  slug: string | null;
  name_zh: string | null;
  brand_name: string | null;
  locale: string;
  announcement?: { text: string; url?: string | null; start?: string | null; end?: string | null } | null;
  logo_url: string | null;
  status: string;
  theme_json: SiteTheme | null;
  seo_json: Record<string, unknown> | null;
  analytics_json: Record<string, unknown> | null;
  created_at: string;
}

export interface EditForm {
  domain: string;
  www_domain: string;
  download_domain: string;
  name_zh: string;
  brand_name: string;
  locale: string;
  message: string; link: string; start: string; end: string;
  logo_url: string;
}

export type ProjectOption = ProjectSummary;

export interface HealthCheckItem {
  check: string;
  label: string;
  status: 'pass' | 'fail' | 'warn' | 'skip';
  detail: string;
}

export interface HealthCheckResponse {
  site_id: number;
  site_domain: string;
  site_name: string;
  overall: 'healthy' | 'unhealthy' | 'warning';
  summary: string;
  checks: HealthCheckItem[];
}

export interface WizardForm {
  project_id: string;
  domain: string;
  www_domain: string;
  download_domain: string;
  name_zh: string;
  brand_name: string;
  slug: string;
  logo_url: string;
  theme: SiteTheme;
}

export interface SeoForm {
  allowGptBot: boolean;
  allowOaiSearchBot: boolean;
  description: string;
  umamiWebsiteId: string;
  umamiScriptUrl: string;
}

export interface ImportPreview {
  project: string;
  site: string;
  hosts: number;
  faq: number;
  features: number;
}

export interface ImportResult {
  site_id: number;
  domain: string;
  slug: string | null;
}
