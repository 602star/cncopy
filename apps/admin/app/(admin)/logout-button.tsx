'use client';

import { useState } from 'react';

/**
 * 退出登录按钮（client 组件）。
 * 通过 POST /api/auth/logout 清除会话 cookie，随后整页跳转到 /login。
 */
export function LogoutButton() {
  const [busy, setBusy] = useState(false);

  async function onLogout() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // 即使请求失败也尝试本地跳转（cookie 未清除时会被 layout 重定向回 /login）
    } finally {
      setBusy(false);
    }
    window.location.replace('/login');
  }

  return (
    <button
      type="button"
      onClick={onLogout}
      disabled={busy}
      className="inline-flex items-center gap-1.5 rounded-[var(--radius)] px-3 py-1.5 text-sm font-medium text-[var(--color-muted-foreground)] transition-colors hover:bg-[var(--color-border)] hover:text-[var(--color-foreground)] disabled:opacity-50"
    >
      <svg
        className="h-4 w-4"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        viewBox="0 0 24 24"
        aria-hidden
      >
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"
        />
      </svg>
      {busy ? '退出中…' : '退出登录'}
    </button>
  );
}
