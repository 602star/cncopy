/** 档案式页面标题:大标题 + 底部 1px 分隔线,可选等宽编号。 */
export default function PageHeader({ title, index }: { title: string; index?: string }) {
  return (
    <div className="mb-8 border-b border-[var(--color-border)] pb-5">
      <div className="flex items-baseline gap-3">
        {index && (
          <span className="font-data text-sm font-semibold text-[var(--color-primary)]">{index}</span>
        )}
        <h1 className="text-3xl font-bold tracking-tight text-[var(--color-foreground)]">{title}</h1>
      </div>
    </div>
  );
}
