import { peekSiteBrand } from '@/lib/site-context';

export const dynamic = 'force-dynamic';

export default async function NotFound() {
  let brand: { brand: string; domain: string } | null = null;
  try {
    brand = await peekSiteBrand();
  } catch {
    brand = null;
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <span className="font-data mb-4 text-xs font-semibold uppercase tracking-[0.25em] text-[var(--color-accent)]">
        Error · Page Not Found
      </span>
      <h1 className="font-display text-8xl font-bold tracking-tight text-[var(--color-foreground)]">
        404
      </h1>
      <p className="mt-4 text-[var(--color-muted-foreground)]">
        {brand ? `${brand.brand} · 页面不存在` : '页面不存在'}
      </p>
      <a
        href="/"
        className="btn-hard mt-8 inline-flex bg-[var(--color-primary)] px-6 py-3 text-sm font-semibold text-[var(--color-primary-foreground)] no-underline"
      >
        返回首页
      </a>
    </div>
  );
}
