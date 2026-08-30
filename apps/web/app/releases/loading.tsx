import { Skeleton } from '@cncopy/ui';

export default function ReleasesLoading() {
  return (
    <div className="space-y-6 p-4 sm:p-6">
      <Skeleton variant="title" width="10rem" />
      <div className="space-y-3">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="rounded-lg border border-[var(--color-border)] p-4">
            <Skeleton variant="text" width="60%" />
            <div className="mt-2">
              <Skeleton variant="text" width="30%" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}