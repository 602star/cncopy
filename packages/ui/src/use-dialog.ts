'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * 弹窗（Modal / Drawer）共享生命周期 hook：
 *
 * - 进出场动画状态机：open=true 先挂载（静止透明帧）→ 下一帧播进场动画；
 *   open=false 播出场动画 → 动画结束后卸载。
 * - body 滚动锁：模块级计数，支持弹窗中再开弹窗的嵌套场景。
 * - 焦点管理：打开时记录来源元素 → 焦点移入弹窗（优先 [data-autofocus]，
 *   其次第一个可聚焦元素，兜底面板自身）→ 关闭后焦点还原。
 * - Tab 焦点陷阱：焦点循环限制在弹窗内，不会漏到底层页面。
 * - Esc 关闭。
 */

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** body 滚动锁计数（嵌套弹窗共用）。 */
let lockCount = 0;

export function useDialogLifecycle(
  open: boolean,
  onClose: () => void,
  exitMs = 160,
): {
  /** 是否渲染（含出场动画期）。 */
  mounted: boolean;
  /** true=进场后/中；false=出场中或初始帧。 */
  visible: boolean;
  /** 面板容器 ref（接收焦点 / 查找可聚焦元素）。 */
  panelRef: React.RefObject<HTMLDivElement | null>;
} {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  // 挂载 / 卸载状态机。
  useEffect(() => {
    if (open) {
      setMounted(true);
      // 双 rAF：确保「静止透明帧」已 paint，再切进场动画类，避免动画起始帧被合并跳过。
      const r1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true));
      });
      return () => cancelAnimationFrame(r1);
    }
    setVisible(false);
    const t = setTimeout(() => setMounted(false), exitMs);
    return () => clearTimeout(t);
  }, [open, exitMs]);

  // body 滚动锁（计数，支持嵌套）。
  useEffect(() => {
    if (!mounted) return;
    lockCount += 1;
    if (lockCount === 1) document.body.style.overflow = 'hidden';
    return () => {
      lockCount -= 1;
      if (lockCount === 0) document.body.style.overflow = '';
    };
  }, [mounted]);

  // 打开时：记录来源焦点 → 焦点移入弹窗；卸载时还原。
  useEffect(() => {
    if (!mounted) return;
    restoreRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    if (panel) {
      const wanted = panel.querySelector<HTMLElement>('[data-autofocus]');
      const first = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (wanted ?? first ?? panel).focus();
    }
    return () => {
      restoreRef.current?.focus?.();
      restoreRef.current = null;
    };
  }, [mounted]);

  // Esc 关闭。
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open, onClose]);

  // Tab 焦点陷阱。
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const panel = panelRef.current;
      if (!panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null,
      );
      if (items.length === 0) {
        e.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      if (e.shiftKey) {
        if (active === first || !panel.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !panel.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [open]);

  return { mounted, visible, panelRef };
}
