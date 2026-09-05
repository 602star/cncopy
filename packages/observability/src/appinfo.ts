/**
 * 应用版本信息 gauge（build info）。
 *
 * 暴露 `cncopy_app_info`（version 恒定 1，label 携带 version / commit / service），
 * 供 Prometheus 用 `label_replace` 或 join 关联部署版本，便于发布后对比指标变化。
 */
import { Gauge } from 'prom-client';
import { registerOrReuse } from './registry';

const appInfo = registerOrReuse<Gauge>(
  'cncopy_app_info',
  () =>
    new Gauge({
      name: 'cncopy_app_info',
      help: 'Application build information (constant 1, labels carry version/commit).',
      labelNames: ['service', 'version', 'commit'] as const,
    }),
);

/**
 * 注册/更新本进程的应用信息。可多次调用（幂等：同名 label 组覆盖为 1）。
 * version / commit 从 env 读取（构建时注入），缺失时回退 'unknown'。
 */
export function setAppInfo(
  service: string,
  opts: { version?: string; commit?: string } = {},
): void {
  const version = opts.version || process.env.APP_VERSION || process.env.npm_package_version || 'unknown';
  const commit = opts.commit || process.env.GIT_COMMIT || 'unknown';
  appInfo.set({ service, version, commit }, 1);
}
