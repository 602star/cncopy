import { and, createDb, createPool, ensureReleaseFts, eq, isNull, lte, or, projects, writeSystemLog } from '@cncopy/db';
import { syncProject } from './sync';
import { closeSync, existsSync, mkdirSync, openSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * 单实例锁：防止两次 cron 重叠时对同一批 project 并发同步。
 *
 * 使用 `wx`（O_EXCL）原子创建锁文件；若已存在且未超过 stale 阈值则视为另一进程仍
 * 在运行（返回 false 退出）。锁文件内容为本进程 PID，便于排查。崩溃遗留的僵尸锁在
 * 超过 GITHUB_SYNC_LOCK_STALE_MS 后会被接管。默认锁文件 `.github-sync.lock` 位于
 * 进程 cwd（已 gitignore）。
 */
function lockFile(): string {
  const override = process.env.GITHUB_SYNC_LOCK_FILE;
  if (override && override.trim() !== '') return override.trim();
  return path.join(process.cwd(), '.github-sync.lock');
}

function lockStaleMs(): number {
  const raw = process.env.GITHUB_SYNC_LOCK_STALE_MS;
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 30 * 60 * 1000; // 默认 30 分钟
}

function acquireLock(): boolean {
  const lock = lockFile();
  mkdirSync(path.dirname(lock), { recursive: true });

  if (existsSync(lock)) {
    const mtime = statSync(lock).mtimeMs;
    if (Date.now() - mtime <= lockStaleMs()) {
      console.error(
        JSON.stringify({ event: 'sync_lock_busy', lock, hint: 'another sync appears to be running' }),
      );
      return false;
    }
    // 僵尸锁：超过阈值，清理后接管
    unlinkSync(lock);
  }

  try {
    const fd = openSync(lock, 'wx');
    writeFileSync(fd, String(process.pid));
    closeSync(fd);
    return true;
  } catch {
    // EEXIST 竞态：另一进程正好拿到了锁
    console.error(JSON.stringify({ event: 'sync_lock_busy', lock }));
    return false;
  }
}

async function main(): Promise<void> {
  if (!acquireLock()) {
    process.exit(0);
  }
  process.on('exit', () => {
    try {
      unlinkSync(lockFile());
    } catch {
      // 忽略：进程退出时清理锁，失败不影响
    }
  });

  const pool = createPool();
  const db = createDb(pool);
  try {
    // 确保 FTS5 检索表与触发器就绪（幂等，含一次性存量回填），
    // 之后 releases 的增删改由触发器自动维护索引。
    ensureReleaseFts(pool);

    // 只同步 ACTIVE 且到期(未同步过或 next_sync_at <= now)的项目。
    const due = await db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.status, 'ACTIVE'),
          or(isNull(projects.next_sync_at), lte(projects.next_sync_at, new Date())),
        ),
      );

    let ok = 0;
    let notModified = 0;
    let errored = 0;
    let skipped = 0;

    for (const p of due) {
      if (!p.github_owner || !p.github_repo) {
        skipped++;
        continue;
      }
      const result = await syncProject(db, p);
      if (result.kind === 'ok') {
        ok++;
        // 有实质变更 → 写 per-project info 详情（供后台「运行日志」按项目排查）。
        if (result.writes > 0 || result.removed > 0 || result.suspectedRemoved > 0) {
          await writeSystemLog(db, {
            service: 'github-sync',
            level: 'info',
            message: `github sync project ok: ${p.key}`,
            context: {
              project_id: p.id,
              project_key: p.key,
              trigger: 'auto',
              releases: result.releases,
              writes: result.writes,
              removed: result.removed,
              suspected_removed: result.suspectedRemoved,
              duration_ms: result.durationMs,
            },
          });
        }
      } else if (result.kind === 'not_modified') {
        notModified++;
        // 无变更（304）→ 不写 per-project 详情，仅计入汇总，避免日志膨胀。
      } else {
        errored++;
        console.error(JSON.stringify({ event: 'sync_error', project: p.key, message: result.message }));
        await writeSystemLog(db, {
          service: 'github-sync',
          level: 'error',
          message: `github sync project error: ${p.key}`,
          context: {
            project_id: p.id,
            project_key: p.key,
            trigger: 'auto',
            message: result.message,
            duration_ms: result.durationMs,
          },
        });
      }
    }

    // 无到期项目时静默退出，避免每轮空扫都写一条 cycle 日志导致日志表膨胀。
    if (due.length === 0) return;

    console.log(
      JSON.stringify({
        event: 'sync_completed',
        due: due.length,
        ok,
        not_modified: notModified,
        errored,
        skipped,
      }),
    );

    // 落库运行日志（G8）：同步周期汇总，供 admin 后台「运行日志」页查看。
    await writeSystemLog(db, {
      service: 'github-sync',
      level: errored > 0 ? 'warn' : 'info',
      message: 'github sync cycle completed',
      context: { due: due.length, ok, not_modified: notModified, errored, skipped },
    });
  } finally {
    pool.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
