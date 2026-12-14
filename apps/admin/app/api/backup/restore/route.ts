import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { resolveDbFile } from '@cncopy/db';
import { findRepoRoot } from '@cncopy/shared';
import { writeAudit } from '@/lib/audit';
import { resolveUploadRoot } from '@/lib/blob-store';
import { defineApi, err, ok } from '@/lib/api';

export const runtime = 'nodejs';
const run = promisify(execFile);

export const POST = defineApi({
  handler: async ({ request, ip }) => {
    const body = await request.json().catch(() => null);
    const name = body?.name;
    if (
      typeof name !== 'string' ||
      path.basename(name) !== name ||
      !name.endsWith('.db') ||
      name.includes('\0')
    )
      return err('validation_failed', 400, { message: '快照名称不合法' });
    const db = resolveDbFile();
    const source = path.join(path.dirname(db), 'backups', name);
    if (!existsSync(source)) return err('not_found', 404, { message: '快照不存在' });
    const root = findRepoRoot(process.cwd());
    try {
      const { stdout } = await run(
        'python3',
        ['-I', '-B', path.join(root, 'deploy/scripts/snapshot.py'), 'restore-control', source],
        {
          cwd: root,
          timeout: 3600000,
          env: {
            ...process.env,
            DATABASE_URL: 'file:' + db,
            UPLOAD_ROOT: resolveUploadRoot(),
            RESTORE_IP_HASH: ip ? createHash('sha256').update(ip).digest('hex') : '',
          },
        },
      );
      return ok({ ok: true, safety: stdout.trim() });
    } catch (error) {
      const detail = String((error as { stderr?: string }).stderr ?? '');
      const message = detail.includes('downloads_active')
        ? '仍有下载正在传输或结算，请稍后重试'
        : detail.includes('incompatible_schema')
          ? '快照结构或迁移版本与当前数据库不一致'
          : /upload|local reference/i.test(detail)
            ? '快照引用的本地文件缺失或校验失败'
            : /locked|temporarily unavailable/i.test(detail)
              ? '数据库正在写入或已有恢复任务，请稍后重试'
              : '恢复失败，请检查快照完整性、磁盘空间和 Python 环境';
      await writeAudit({
        action: 'backup.restore_failed',
        entity_type: 'system',
        after: { name, message },
        ip,
      });
      return err('restore_failed', 409, { message });
    }
  },
});
