import { and, downloadFeedback as feedback, eq, isNull } from '@cncopy/db';
import { z } from 'zod';
import { conflict, defineIdApi, ok } from '@/lib/api';
import { writeAuditInTransaction } from '@/lib/audit';

export const PATCH = defineIdApi({
  positive: true,
  body: z.object({
    reports: z.number().int().positive(),
    note: z.string().trim().max(300).optional(),
  }),
  handler: async ({ db, ip }, id, { reports, note }) =>
    db.transaction((tx) => {
      const result = tx
        .update(feedback)
        .set({ resolved_at: new Date() })
        .where(
          and(eq(feedback.id, id), eq(feedback.reports, reports), isNull(feedback.resolved_at)),
        )
        .run();
      if (!result.changes) return conflict('feedback_changed', '反馈已发生变化，请刷新后重试');
      writeAuditInTransaction(tx, {
        action: 'download_feedback.resolve',
        entity_type: 'download_feedback',
        entity_id: id,
        after: { reports, note },
        ip,
      });
      return ok({ id });
    }),
});
