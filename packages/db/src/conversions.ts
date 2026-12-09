import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { Db } from './client';
import { conversionVisits } from './schema';

export function recordConversionVisit(
  db: Db,
  input: { siteId: number; visitorHash: string; slug: string; title: string },
) {
  db.insert(conversionVisits)
    .values({
      site_id: input.siteId,
      visitor_hash: input.visitorHash,
      guide_slug: input.slug,
      guide_title: input.title,
    })
    .onConflictDoNothing()
    .run();
  return db
    .select()
    .from(conversionVisits)
    .where(
      and(
        eq(conversionVisits.site_id, input.siteId),
        eq(conversionVisits.visitor_hash, input.visitorHash),
        eq(conversionVisits.guide_slug, input.slug),
      ),
    )
    .get()!;
}
export function findConversionVisit(db: Db, siteId: number, visitorHash: string, slug: string) {
  return db
    .select()
    .from(conversionVisits)
    .where(
      and(
        eq(conversionVisits.site_id, siteId),
        eq(conversionVisits.visitor_hash, visitorHash),
        eq(conversionVisits.guide_slug, slug),
      ),
    )
    .get();
}
export function markConversionClick(db: Db, siteId: number, visitorHash: string, slug: string) {
  db.update(conversionVisits)
    .set({ clicked_at: sql`COALESCE(${conversionVisits.clicked_at}, unixepoch())` })
    .where(
      and(
        eq(conversionVisits.site_id, siteId),
        eq(conversionVisits.visitor_hash, visitorHash),
        eq(conversionVisits.guide_slug, slug),
      ),
    )
    .run();
}
export function validConversionVisitId(db: Db, siteId: number, id?: number | null): number | null {
  if (!id) return null;
  return (
    db
      .select({ id: conversionVisits.id })
      .from(conversionVisits)
      .where(
        and(
          eq(conversionVisits.id, id),
          eq(conversionVisits.site_id, siteId),
          isNotNull(conversionVisits.clicked_at),
        ),
      )
      .get()?.id ?? null
  );
}
