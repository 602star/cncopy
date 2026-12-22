'use client';

import { hashHue } from '@/lib/presentation';

const LEGACY_SHA256_RE = /^[0-9a-f]{64}$/i;

/**
 * IP 展示组件：确定性色块（同一 IP/hash 永远同一颜色）+ 文本。
 * - 明文 IP（IPv4/IPv6）：完整展示；
 * - 历史 64 位 SHA-256 IP 哈希：列表开启 truncate 时截断为短前缀。
 */
export function IpBadge({ text, truncate = false }: { text: string | null; truncate?: boolean }) {
  if (!text) return <span className="text-[var(--color-muted-foreground)]">—</span>;
  const hue = hashHue(text);
  const display = truncate && LEGACY_SHA256_RE.test(text) ? `${text.slice(0, 12)}…` : text;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
        style={{ backgroundColor: `hsl(${hue} 70% 50%)` }}
      />
      <span className="font-mono text-xs text-[var(--color-foreground)]">{display}</span>
    </span>
  );
}
