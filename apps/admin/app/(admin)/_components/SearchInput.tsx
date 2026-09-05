'use client';

import { Input } from '@cncopy/ui';
import { SearchIcon } from '../_components/icons';

/**
 * 列表页统一搜索框（带搜索图标）。
 * 替换各页面手写的 `<input className="w-56 rounded-md border border-gray-300 …">`。
 */
export function SearchInput({
  value,
  onChange,
  placeholder = '搜索…',
  className = '',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-muted-foreground)]" />
      <Input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-56 pl-9"
      />
    </div>
  );
}
