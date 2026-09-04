import { Skeleton } from '@cncopy/ui';

export default function HomeLoading() {
  return (
    <div className="space-y-10 py-10">
      {/* Hero skeleton:期刊封面式布局 */}
      <div className="space-y-5 border-b-2 border-[var(--color-border)] pb-14 pt-8">
        <div className="flex items-center gap-3">
          <Skeleton variant="rect" width="6rem" height="1.4rem" />
          <Skeleton variant="rect" width="40%" height="1px" />
          <Skeleton variant="rect" width="8rem" height="1rem" />
        </div>
        <Skeleton variant="title" width="55%" height="3rem" className="!h-14" />
        <Skeleton variant="text" width="65%" height="1.5rem" />
        <div className="flex gap-6 pt-6">
          <Skeleton variant="rect" width="9rem" height="3.2rem" />
          <Skeleton variant="rect" width="7rem" height="3.2rem" />
        </div>
      </div>

      {/* 双栏区块骨架 */}
      <div className="grid gap-10 lg:grid-cols-2">
        <div className="space-y-4">
          <Skeleton variant="title" width="40%" />
          <Skeleton variant="card" height="7.5rem" />
        </div>
        <div className="space-y-4">
          <Skeleton variant="title" width="40%" />
          <Skeleton variant="card" height="7.5rem" />
        </div>
      </div>

      {/* 特性卡片骨架 */}
      <div className="space-y-4">
        <Skeleton variant="title" width="30%" />
        <div className="grid gap-px border border-[var(--color-border)] sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} variant="card" className="rounded-none" />
          ))}
        </div>
      </div>
    </div>
  );
}
