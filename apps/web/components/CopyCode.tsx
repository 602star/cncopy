'use client';

import { useState } from 'react';

export default function CopyCode({ text }: { text: string }) {
  const [label, setLabel] = useState('复制代码');
  return (
    <button
      type="button"
      aria-live="polite"
      className="rounded border border-[var(--color-border)] px-2 py-1 text-xs hover:text-[var(--color-primary)]"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setLabel('已复制');
        } catch {
          setLabel('请手动复制');
        }
      }}
    >
      {label}
    </button>
  );
}
