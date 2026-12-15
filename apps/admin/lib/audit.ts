import { createHash } from 'node:crypto';
import { auditLogs, createDb, type Db } from '@cncopy/db';
import { getPool } from './db';

function hashIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  return createHash('sha256').update(ip).digest('hex');
}

export interface AuditInput {
  action: string;
  entity_type:
    | 'project'
    | 'project_classification'
    | 'site'
    | 'host'
    | 'redeem_batch'
    | 'redeem_code'
    | 'ad_campaign'
    | 'ad_placement'
    | 'ad_slot'
    | 'asset_distribution'
    | 'release'
    | 'gateway_node'
    | 'download_feedback'
    | 'system';
  entity_id?: number;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  ip?: string | null;
  /** 默认 'admin'；登录失败/锁定等场景传入 'anonymous'。 */
  actor?: string;
}

/** 所有后台 mutation 必须写 audit log(§17.5)。 */
export async function writeAudit(input: AuditInput): Promise<void> {
  writeAuditInTransaction(createDb(getPool()), input);
}

export function writeAuditInTransaction(db: Pick<Db, 'insert'>, input: AuditInput): void {
  db.insert(auditLogs)
    .values({
      actor: input.actor ?? 'admin',
      action: input.action,
      entity_type: input.entity_type,
      entity_id: input.entity_id,
      before: input.before ?? null,
      after: input.after ?? null,
      ip_hash: hashIp(input.ip),
    })
    .run();
}
