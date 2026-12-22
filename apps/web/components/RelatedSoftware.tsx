import { createDb } from '@cncopy/db';
import { getPool } from '@/lib/db';
import { recommendations } from '@/lib/directory';
import { adaptiveGridCols } from '@/lib/grid-cols';

export default function RelatedSoftware({ domain }: { domain: string }) {
  const items = recommendations(createDb(getPool()),domain);
  if (!items.length) return null;
  return (
    <section className="mt-12 border-t-2 border-[var(--color-foreground)] pt-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-display text-xl font-bold">相关软件</h2>
        <a className="text-sm text-[var(--color-primary)]" href="/search">
          浏览全部 →
        </a>
      </div>
      <div className={`grid gap-4 ${adaptiveGridCols(items.length, 3)}`}>
        {items.map((item) => (
          <a
            key={item.base}
            href={item.base + '/'}
            className="border border-[var(--color-border)] bg-[var(--color-card-background)] p-5 hover:border-[var(--color-primary)]"
          >
            <strong className="break-all">{item.name} ↗</strong>
            <p className="mt-2 break-all text-sm text-[var(--color-muted-foreground)]">
              {[item.group, item.tag].filter(Boolean).join(' · ')}
            </p>
          </a>
        ))}
      </div>
    </section>
  );
}
