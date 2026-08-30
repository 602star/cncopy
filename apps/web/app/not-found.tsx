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
      <h1 className="text-6xl font-bold text-[var(--color-foreground)]">404</h1>
      <p className="mt-3 text-[var(--color-muted-foreground)]">
        {brand ? `${brand.brand} · 页面不存在` : '页面不存在'}
      </p>
      <a
        href="/"
        className="mt-6 inline-flex rounded-md bg-[var(--color-primary)] px-5 py-2.5 text-sm font-medium text-[var(--color-primary-foreground)] no-underline transition-colors hover:opacity-90"
      >
        返回首页
      </a>
    </div>
  );
}