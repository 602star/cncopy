import { SITE_BUNDLE_SCHEMA_VERSION, siteBundleSchema, type SiteBundle } from './schema';

/**
 * 校验站点定义包(§4.1 / §4.5)。
 *
 * 门禁职责:
 *  - schema_version 不匹配即报错,拒绝静默错读;
 *  - .strict() 拒绝未知字段;
 *  - 枚举/类型/缺字段错误统一返回结构化 issues;
 *  - 供 CLI、后台 API、外部 AI 工作流复用。
 */

export interface BundleValidationIssue {
  path: string;
  message: string;
}

export type ValidateSiteBundleResult =
  { ok: true; bundle: SiteBundle } | { ok: false; errors: BundleValidationIssue[] };

function issuesFrom(error: unknown): BundleValidationIssue[] {
  const err = error as { issues?: unknown[]; errors?: unknown[] };
  const list = err?.issues ?? err?.errors;
  if (!Array.isArray(list)) {
    return [{ path: '(root)', message: error instanceof Error ? error.message : String(error) }];
  }
  return list.map((raw) => {
    const issue = (raw ?? {}) as { path?: unknown; message?: unknown };
    const path = Array.isArray(issue.path) ? issue.path.map((p) => String(p)).join('.') : '(root)';
    return { path, message: String(issue.message ?? 'invalid') };
  });
}

export function validateSiteBundle(input: unknown): ValidateSiteBundleResult {
  // schema_version 显式门禁:给出更友好的错误信息。
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const version = (input as Record<string, unknown>).schema_version;
    if (version !== SITE_BUNDLE_SCHEMA_VERSION) {
      return {
        ok: false,
        errors: [
          {
            path: 'schema_version',
            message: `不支持的 schema_version: ${JSON.stringify(version)}(当前支持 ${SITE_BUNDLE_SCHEMA_VERSION})`,
          },
        ],
      };
    }
  }

  const parsed = siteBundleSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, errors: issuesFrom(parsed.error) };
  }
  const { site, hosts } = parsed.data;
  const primary = hosts.filter((h) => h.enabled && h.host_type === 'PRIMARY');
  const names = hosts.map((h) => h.hostname);
  if (
    primary.length !== 1 ||
    primary[0]?.hostname !== site.domain ||
    !primary[0].is_canonical ||
    hosts.some((h) => h.enabled && h.is_canonical && h.host_type !== 'PRIMARY') ||
    new Set(names).size !== names.length ||
    [...names, site.www_domain, site.download_domain].some(
      (n) =>
        n !== null &&
        !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(n),
    )
  )
    return {
      ok: false,
      errors: [
        {
          path: 'hosts',
          message: '请使用唯一、已启用且与站点域名一致的规范主域，域名须小写且不可重复',
        },
      ],
    };
  return { ok: true, bundle: parsed.data };
}

/** 解析(校验通过后)并返回 bundle;非法时抛错。 */
export function parseSiteBundle(input: unknown): SiteBundle {
  const result = validateSiteBundle(input);
  if (!result.ok) {
    throw new Error(
      `site bundle 校验失败: ${result.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
    );
  }
  return result.bundle;
}
