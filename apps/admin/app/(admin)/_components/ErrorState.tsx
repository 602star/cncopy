'use client';

import { EmptyState, Button } from '@cncopy/ui';
import { AlertIcon } from './icons';

/**
 * 后台列表加载失败态（统一「加载失败 + 重试」视觉）。
 * 修复此前 useApi 的 error 字段被丢弃、失败被误渲染成「暂无数据」的问题。
 */
export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <EmptyState
      icon={<AlertIcon className="h-6 w-6" />}
      title="加载失败"
      description={message}
      action={
        <Button variant="secondary" onClick={onRetry}>
          重试
        </Button>
      }
    />
  );
}
