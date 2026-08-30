import { Skeleton } from '@cncopy/ui';

export default function DownloadLoading() {
  return (
    <div className="space-y-6 p-4 sm:p-6">
      <Skeleton variant="title" width="8rem" />
      <Skeleton variant="text" width="70%" />
      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex items-center justify-between rounded-lg border border-[var(--color-border)] p-4">
            <div className="space-y-2">
              <Skeleton variant="text" width="12rem" />
              <Skeleton variant="text" width="8rem" />
            </div>
            <Skeleton variant="rect" width="7rem" height="2.5rem" />
          </div>
        ))}
      </div>
    </div>
  );
}