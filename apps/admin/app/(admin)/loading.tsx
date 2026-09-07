import { Skeleton } from '@cncopy/ui';

/**
 * 后台路由级加载骨架，覆盖 (admin) 下所有页面首次进入，
 * 避免个别 CRUD 页数据未就绪时的白屏闪烁。
 */
export default function AdminLoading() {
  return (
    <div className="space-y-6">
      <Skeleton variant="title" width="30%" height="1.75rem" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} variant="card" height="6rem" />
        ))}
      </div>
      <Skeleton variant="card" height="18rem" />
    </div>
  );
}
