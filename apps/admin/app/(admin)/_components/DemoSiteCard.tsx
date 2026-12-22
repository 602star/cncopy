'use client';

import Link from 'next/link';
import { Badge, Card } from '@cncopy/ui';
import { useDeployment } from '@/components/DeploymentContext';
import { previewOrigin } from '@/lib/deployment';

export function DemoSiteCard({ name }: { name: string }) {
  const { webOrigin } = useDeployment();
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-medium">{name}</h2>
            <Badge variant="success">演示中</Badge>
          </div>
          <p className="mt-1 text-sm text-[var(--color-muted-foreground)]">
            内置演示站仅供预览，不计入站点总数。上线任意正式站点后自动隐藏。
          </p>
        </div>
        <div className="flex gap-4 text-sm text-[var(--color-primary)]">
          <a
            href={previewOrigin(webOrigin)}
            target="_blank"
            rel="noreferrer"
            className="hover:underline"
          >
            访问演示站 ↗
          </a>
          <Link href="/settings#demo-site" className="hover:underline">
            演示站设置
          </Link>
        </div>
      </div>
    </Card>
  );
}
