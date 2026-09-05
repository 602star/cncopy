import type { ReactNode } from 'react';

/** 键位提示胶囊（命令面板 / 快捷键引导共用）。 */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="shrink-0 rounded border border-[var(--color-border)] bg-[var(--color-background)] px-1.5 py-0.5 font-data text-xs text-[var(--color-muted-foreground)]">
      {children}
    </kbd>
  );
}