import { sql, type Db } from '@cncopy/db';
import { createLogger } from '@cncopy/shared';

const logger = createLogger('quota-recovery');

// 先只读探测，空闲时不抢占 SQLite 写锁。DELETE RETURNING 确保多个调度进程只返还一次。
export function recoverQuota(db: Db) {
  if (
    !db.get(
      sql`SELECT 1 FROM download_request_charges WHERE expires_at<=unixepoch() AND pending>0 LIMIT 1`,
    )
  )
    return 0;
  return db.transaction((tx) => {
    const abandoned = tx.all<{
      ticket_id: number;
      request_hash: string;
    }>(sql`DELETE FROM download_request_charges WHERE request_hash IN
      (SELECT request_hash FROM download_request_charges WHERE pending>0 AND expires_at<=unixepoch() ORDER BY expires_at LIMIT 1000)
      RETURNING ticket_id, request_hash`);
    let recovered = 0;
    for (const row of abandoned) {
      const updated =
        tx.run(sql`UPDATE download_tickets SET max_requests=max_requests+1,consumed_at=NULL
        WHERE id=${row.ticket_id} AND status='ACTIVE' AND expires_at>unixepoch()`);
      if (!updated.changes) continue;
      recovered++;
      tx.run(sql`UPDATE download_attempts SET state='failed',outcome='GATEWAY_INTERRUPTED',refunded=1,updated_at=unixepoch()
        WHERE ticket_id=${row.ticket_id} AND charge_hash=${row.request_hash} AND state<>'ended'`);
    }
    if (recovered)
      tx.run(sql`INSERT INTO quota_recoveries(id,total) VALUES(1,${recovered})
      ON CONFLICT(id) DO UPDATE SET total=total+excluded.total`);
    return abandoned.length;
  });
}

export function startQuotaRecovery(getDb: () => Db) {
  function tick() {
    try {
      recoverQuota(getDb());
    } catch (error) {
      logger.error('quota_recovery_failed', { error: String(error) });
    }
  }
  tick();
  const timer = setInterval(tick, 15000);
  timer.unref();
  return () => clearInterval(timer);
}
