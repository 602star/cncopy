/** 期刊式页面标题:大标题 + 双线下沿,可选等宽编号。 */
export default function PageHeader({ title, index }: { title: string; index?: string }) {
  return (
    <div className="mb-10">
      <div className="flex items-baseline gap-3">
        {index && (
          <span className="font-data text-sm font-bold text-[var(--color-accent)]">{index}</span>
        )}
        <h1 className="font-display text-4xl font-bold tracking-tight text-[var(--color-foreground)]">
          {title}
        </h1>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <div className="h-0.5 w-12 bg-[var(--color-accent)]" />
        <div className="h-px flex-1 bg-[var(--color-border)]" />
      </div>
    </div>
  );
}
