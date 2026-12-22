'use client';

import { useMemo } from 'react';
import { apiGet, useApi } from './api-client';
import type { ProjectSummary } from './project-classification';

export interface SiteSummary {
  id: number;
  project_id: number;
  domain: string;
  name_zh: string | null;
  brand_name?: string | null;
  slug?: string | null;
  www_domain?: string | null;
  download_domain?: string | null;
}

export interface ResourceOption {
  value: string;
  label: string;
  project?: ProjectSummary;
  keywords?: string;
}

export function projectOptions(projects: ProjectSummary[]): ResourceOption[] {
  return projects.map((project) => ({
    value: String(project.id),
    label: `${project.name} · ${project.key} (#${project.id})`,
    project,
  }));
}

export function siteOptions(sites: SiteSummary[], projects: ProjectSummary[]): ResourceOption[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  return sites.map((site) => {
    const project = byId.get(site.project_id);
    const title = site.name_zh || site.brand_name || site.slug;
    return {
      value: String(site.id),
      label: [site.domain, title, project?.name].filter(Boolean).join(' · ') + ` (#${site.id})`,
      keywords: [site.slug, site.brand_name, site.www_domain, site.download_domain].join(' '),
      project,
    };
  });
}

export function useSiteDirectory(
  initialData?: { sites: SiteSummary[]; projects: ProjectSummary[] } | null,
) {
  const api = useApi<{ sites: SiteSummary[]; projects: ProjectSummary[] }>(
    () => apiGet('/api/sites?include=projects&view=options'),
    [],
    { initialData },
  );
  const options = useMemo(
    () => siteOptions(api.data?.sites ?? [], api.data?.projects ?? []),
    [api.data],
  );
  return { ...api, options };
}
