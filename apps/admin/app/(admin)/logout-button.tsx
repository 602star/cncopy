'use client';

import { useState } from 'react';

/**
 * 退出登录按钮（client 组件）。
 * 通过 POST /api/auth/logout 清除会话 cookie，随后整页跳转到 /login。
 * 之前的实现用 <Link href="/api/auth/logout">（GET），但该路由只接受 POST，
 * 会导致 405 且 cookie 不被清除。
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
      className="text-sm text-gray-500 hover:text-gray-700 disabled:opacity-50"
    >
      {busy ? '退出中…' : '退出登录'}
    </button>
  );
}
