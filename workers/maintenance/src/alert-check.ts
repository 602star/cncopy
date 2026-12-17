import {
  and,
  eq,
  gt,
  gte,
  lt,
  or,
  sql,
  assetDistributions as pan,
  downloadSessions as sessions,
  sites,
  siteRules,
  projects,
  redeemBatches,
  redeemCodes,
  cardInventory,
  downloadFeedback as feedback,
  isNull,
  type Db,
} from '@cncopy/db';
import {
  gatewaySnapshot,
  downloadMatrix,
  probeReleaseLinks,
  updateAlerts,
  type AlertEvent,
  type AlertSeverity,
} from '@cncopy/services';
import { createLogger } from '@cncopy/shared';
import { backupHealth } from './backup-scheduler';

const logger = createLogger('alert-check');
export function collectAlerts(db: Db, now: Date, links?: Set<string>) {
  const alerts: AlertEvent[] = [];
  const add = (
    key: string,
    summary: string,
    message: string,
    severity: AlertSeverity = 'warning',
  ) => alerts.push({ key, summary, message, severity });
  for (const p of db
    .select({ id: projects.id, key: projects.key, n: projects.consecutive_failures })
    .from(projects)
    .where(and(eq(projects.sync_status, 'error'), gt(projects.consecutive_failures, 2)))
    .all()) {
    add('sync:' + p.id, '同步异常 · ' + p.key, `项目 ${p.key} 连续同步失败 ${p.n} 次`);
  }
  const nodes = gatewaySnapshot(db, now);
  const checkRelease = downloadMatrix(db);
  const mappings = db
    .select({
      project: sites.project_id,
      domain: sites.domain,
      github: siteRules.github,
      direct: siteRules.direct,
    })
    .from(sites)
    .leftJoin(siteRules, eq(siteRules.site_id, sites.id))
    .where(eq(sites.status, 'ACTIVE'))
    .all();
  const byProject = new Map<number, typeof mappings>();
  for (const row of mappings) {
    const list = byProject.get(row.project) ?? [];
    list.push(row);
    byProject.set(row.project, list);
  }
  const ready = nodes.some((n) => n.health === 'ready');
  for (const p of db
    .select({
      id: projects.id,
      key: projects.key,
      due: projects.authorization_expires_at,
      visibility: projects.github_visibility,
    })
    .from(projects)
    .where(eq(projects.status, 'ACTIVE'))
    .all()) {
    if (p.due) {
      const days = Math.ceil((+p.due - +now) / 86400000);
      const stage = [0, 1, 7, 30].find((limit) => days <= limit);
      if (stage !== undefined) {
        const label = stage === 0 ? '已过期' : '将在 ' + stage + ' 天内到期';
        add(
          'authorization:' + p.id,
          '授权' + label + ' · ' + p.key,
          p.key + ' 授权' + label + '，到期日 ' + p.due.toISOString().slice(0, 10),
          stage <= 1 ? 'critical' : 'warning',
        );
      }
    }
    const failures: string[] = [];
    for (const site of byProject.get(p.id) ?? []) {
      const check = checkRelease(
        p.id,
        site.github === false ? 'DISABLED' : p.visibility,
        ready && site.direct !== false,
        links,
      );
      if (!check.ok) failures.push(site.domain + ' · ' + check.detail);
    }
    if (failures.length) add('release:' + p.id, '默认下载异常 · ' + p.key, failures.join('，'));
  }
  for (const node of nodes) {
    if (!node.enabled) continue;
    if (node.health !== 'ready') {
      // 首次部署留出两次心跳的注册时间。
      if (node.last_heartbeat_at || now.getTime() - node.created_at.getTime() > 60_000) {
        const reason =
          node.health === 'unhealthy'
            ? '健康检查失败'
            : node.health === 'stale'
              ? '指标过期'
              : '心跳超时';
        add(
          'node:' + node.node_id,
          '网关不可用 · ' + node.name,
          `节点 ${node.name}（${node.node_id}）${reason}，已退出调度`,
          'critical',
        );
      }
    }
    const ratio = node.latest?.disk_usage;
    if (ratio != null && ratio >= 0.9)
      add(
        'disk:' + node.node_id,
        '磁盘水位过高 · ' + node.name,
        `节点 ${node.name} 磁盘已用 ${(ratio * 100).toFixed(1)}%`,
        ratio >= 0.95 ? 'critical' : 'warning',
      );
  }
  const failures = db
    .select({
      site: sites.id,
      domain: sites.domain,
      total: sql<number>`count(*)`,
      failed: sql<number>`sum(case when ${sessions.outcome} <> 'success' then 1 else 0 end)`,
    })
    .from(sessions)
    .innerJoin(sites, eq(sites.id, sessions.site_id))
    .where(
      and(
        gte(sessions.created_at, new Date(now.getTime() - 900_000)),
        lt(sessions.created_at, now),
        sql`${sessions.outcome} not in ('CLIENT_ABORT', '')`,
      ),
    )
    .groupBy(sites.id)
    .all();
  for (const r of failures) {
    const rate = r.failed / r.total;
    if (r.total >= 20 && rate >= 0.1)
      add(
        'download:' + r.site,
        '下载失败率过高 · ' + r.domain,
        `${r.domain} 近 15 分钟失败 ${r.failed}/${r.total} 次（${(rate * 100).toFixed(1)}%），已排除用户中断`,
        rate >= 0.3 ? 'critical' : 'warning',
      );
  }
  const dead = db
    .select({ id: pan.id, project: projects.name, provider: pan.provider })
    .from(pan)
    .innerJoin(projects, eq(pan.project_id, projects.id))
    .where(
      and(
        eq(pan.type, 'PAN'),
        or(
          eq(pan.status, 'INVALID'),
          and(
            or(eq(pan.status, 'READY'), eq(pan.status, 'AUTH_REQUIRED')),
            eq(pan.pan_health, 'dead'),
          ),
        ),
      ),
    )
    .all();
  for (const d of dead)
    add(
      'pan:' + d.id,
      '网盘失效 · ' + d.project + ' / ' + d.provider,
      `项目 ${d.project} 的 ${d.provider} 分享链接已失效，请更换或停用`,
    );
  for (const f of db
    .select({
      id: feedback.id,
      domain: sites.domain,
      target: feedback.target,
      reason: feedback.reason,
      reports: feedback.reports,
    })
    .from(feedback)
    .innerJoin(sites, eq(feedback.site_id, sites.id))
    .where(isNull(feedback.resolved_at))
    .all()) {
    add(
      'feedback:' + f.id,
      '下载反馈 · ' + f.domain + ' · ' + f.reason,
      f.domain +
        ' ' +
        f.target +
        ' 收到反馈「' +
        f.reason +
        '」，累计 ' +
        f.reports +
        ' 次，请在仪表盘处理',
    );
  }
  const nowSec = Math.floor(now.getTime() / 1000);
  const batchStocks = db
    .select({
      id: redeemBatches.id,
      name: redeemBatches.name,
      channel: redeemBatches.sales_channel,
      quantity: redeemBatches.quantity,
      automatic: sql<number>`count(${cardInventory.code_id})`,
      available: sql<number>`COALESCE(SUM(CASE WHEN ${cardInventory.issued_at} IS NULL AND (${cardInventory.code_id} IS NULL OR (${redeemCodes.used_count} = 0 AND ${redeemCodes.valid_from} <= ${nowSec})) AND ${redeemCodes.enabled} = 1 AND (${redeemCodes.expires_at} IS NULL OR ${redeemCodes.expires_at} > ${nowSec}) AND (${redeemCodes.max_uses} IS NULL OR ${redeemCodes.used_count} < ${redeemCodes.max_uses}) THEN 1 ELSE 0 END), 0)`,
    })
    .from(redeemBatches)
    .leftJoin(redeemCodes, eq(redeemCodes.batch_id, redeemBatches.id))
    .leftJoin(cardInventory, eq(cardInventory.code_id, redeemCodes.id))
    .groupBy(redeemBatches.id)
    .all();
  for (const b of batchStocks) {
    if (b.quantity >= 10 || b.automatic > 0) {
      const avail = Number(b.available) || 0;
      if (avail / b.quantity < 0.1) {
        const ch = b.channel ? `（渠道 ${b.channel}）` : '';
        add(
          'stock:' + b.id,
          '兑换码库存不足 · ' + b.name,
          `批次「${b.name}」${ch}仅剩 ${avail}/${b.quantity} 枚，请及时补货`,
        );
      }
    }
  }

  const backup = backupHealth(db, now);
  if (backup.failed)
    add(
      'backup:full-backup',
      '完整备份或恢复演练失败',
      '请检查维护日志、备份空间、站点目录和上传文件。',
      'critical',
    );
  if (backup.timeout)
    add('backup:timeout', '完整备份超时', '备份运行超过一小时，请检查备份进程和存储。', 'critical');
  if (backup.overdue)
    add(
      'backup:overdue',
      '完整备份未按时执行',
      '调度心跳或已验证备份已超出宽限期，请检查独立备份任务。',
      'critical',
    );
  return alerts;
}

export async function checkAlerts(
  db: Db,
  results: ReadonlyArray<{ task: string; status: string }> = [],
): Promise<{ task: string; status: 'ok' | 'error'; message: string; count?: number }> {
  const task = 'check-alerts';
  try {
    const now = new Date();
    const links = new Set<string>();
    let alerts = collectAlerts(db, now, links);
    const checked = await probeReleaseLinks(db, links);
    if (checked) alerts = collectAlerts(db, new Date());
    if (results.some((r) => r.task === 'auto-backup' && r.status === 'error')) {
      alerts.push({
        key: 'backup:auto-backup',
        severity: 'critical',
        summary: '数据库定时快照失败',
        message: '请查看维护日志及数据库目录的可用空间与写入权限。',
      });
    }
    const result = await updateAlerts(db, 'platform', alerts, now);
    return {
      task,
      status: result.failed.length ? 'error' : 'ok',
      count: alerts.length,
      message: `公开链接 ${links.size} 条，本轮检查 ${checked} 条，当前告警 ${alerts.length} 条，送达 ${result.delivered.length}，失败 ${result.failed.length}`,
    };
  } catch (error) {
    logger.error('alert check failed', { error: String(error) });
    return { task, status: 'error', message: String(error) };
  }
}
