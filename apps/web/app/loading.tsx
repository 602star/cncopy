import { Skeleton } from '@cncopy/ui';

export default function HomeLoading() {
  return (
    <div className="space-y-8 p-4 sm:p-6">
      {/* Hero skeleton */}
      <div className="space-y-4 py-12 text-center">
        <Skeleton variant="title" width="50%" className="mx-auto" />
        <Skeleton variant="text" width="70%" className="mx-auto" />
        <div className="flex justify-center gap-4 pt-4">
          <Skeleton variant="rect" width="8rem" height="3rem" />
          <Skeleton variant="rect" width="8rem" height="3rem" />
        </div>
      </div>

      {/* Card skeletons */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} variant="card" />
        ))}
      </div>
    </div>
  );
}