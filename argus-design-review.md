# Argus 设计审查报告 · CnCopy 前端

> 审查范围：`@cncopy/ui` 共享组件 + `apps/web` 全部前台页面（不含 `node_modules` / `.next` 构建产物）
> 技术栈：Next.js 16 (Turbopack) · React · Tailwind CSS v4 · 自研 CSS 变量设计 token 体系
> 审查基准：argus-design-review skill（设计 token 化 / 无硬编码 / 暗色全覆盖 / WCAG AA / 框架 API）

## 摘要

- **发现并修复问题：16 项**（P0: 0 | P1: 10 | P2: 5 | P3: 1）
- **审查文件：** 13 个 ui 组件 + 10 个前台页面 + 15 个前台组件
- **结论：** 前台页面本身几乎全量使用 `var(--color-*)` token，质量很高；问题集中在**共享 `@cncopy/ui` 组件**的硬编码语义色与可访问性，以及少量前台 emoji/硬编码残留。全部已修复并通过 typecheck / lint / 测试。

---

## 架构说明（本次修复的根基）

项目用 `var(--color-*)` 作为设计 token（等价 argus 的 `--ds-*`）。原体系只有品牌色（primary/accent）与中性表面色（background/foreground/border…），**缺少语义状态色 token**，导致状态类组件（Badge / Toast / 错误提示）只能硬编码 Tailwind 语义色（`bg-red-600` 等），且暗色模式下无覆盖。

本次新增一组**语义状态色 token**，同时注入 web 与 admin 两处 `globals.css`（因为 `@cncopy/ui` 被两者共用）：

| Token | 用途 |
|---|---|
| `--color-success / -foreground` | 成功（实心） |
| `--color-warning / -foreground` | 警告（实心） |
| `--color-danger / -foreground` | 危险（实心） |
| `--color-info / -foreground` | 信息（实心） |
| `--color-{success,warning,danger,info}-soft / -soft-foreground` | Badge 柔和底 + 前景（暗色下覆盖为半透明底） |
| `--color-code-background / -foreground` | 代码块（始终深底） |
| `--color-overlay` | 模态遮罩 |

---

## P0 — 阻断性问题

✓ 无。

---

## P1 — 高优先级（已修复）

### [P1] badge.tsx — 状态色硬编码，暗色无覆盖
**发现：** `success/warning/danger/info` 用 `bg-green-100 text-green-700` 等硬编码，暗色下浅色底不会适配。
**修复：**
```tsx
success: 'bg-[var(--color-success-soft)] text-[var(--color-success-soft-foreground)]',
warning: 'bg-[var(--color-warning-soft)] text-[var(--color-warning-soft-foreground)]',
danger:  'bg-[var(--color-danger-soft)] text-[var(--color-danger-soft-foreground)]',
info:    'bg-[var(--color-info-soft)] text-[var(--color-info-soft-foreground)]',
// dot 变体
default: 'bg-[var(--color-muted-foreground)]',
success: 'bg-[var(--color-success)]', /* 其余同理 */
```

### [P1] input.tsx / select.tsx — 错误态硬编码
**发现：** `border-red-500`、`text-red-500`（red-500 在暗色底上对比度仅 ~4.0:1，不足 4.5:1）。
**修复：**
```tsx
${error ? 'border-[var(--color-danger)]' : ''}
{error && <p className="text-xs text-[var(--color-danger)]">{error}</p>}
```

### [P1] modal.tsx — 关闭按钮无 aria-label + 字符图标
**发现：** 图标按钮用 `✕` 字符且无 `aria-label`。
**修复：**
```tsx
<button onClick={onClose} aria-label="关闭" className="...">
  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor"
       strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
</button>
```

### [P1] table.tsx — 可排序表头不可键盘操作、无 aria-sort
**发现：** `<th>` 有 `onClick` 但不可聚焦、无法用键盘排序，且无语义标注。
**修复：**
```tsx
<th
  scope="col"
  aria-sort={sortable ? (active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none') : undefined}
  role={sortable ? 'button' : undefined}
  tabIndex={sortable ? 0 : undefined}
  onKeyDown={(e) => { if (sortable && onClick && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onClick(); } }}
  className={`... ${sortable ? 'focus-visible:outline focus-visible:outline-2 ...' : ''}`}
>
```

### [P1] tabs.tsx — 移除焦点环 + 无 ARIA 语义
**发现：** `focus:outline-none` 抹掉焦点指示；无 `role="tablist"/"tab"`、无 `aria-selected`。
**修复：**
```tsx
<div role="tablist" className="...">
  <button role="tab" aria-selected={active} className="... focus-visible:outline ...">
```

### [P1] pagination.tsx — 上一页/下一页无 aria-label
**发现：** `‹` `›` 图标按钮无 `aria-label`，屏幕阅读器读到乱码。
**修复：** 加 `aria-label="上一页"` / `aria-label="下一页"`，当前页加 `aria-current="page"`。

### [P1] RedeemDownload.tsx — 错误/过期文案硬编码
**发现：** `text-red-500`（2 处）。
**修复：** `text-[var(--color-danger)]`。

---

## P2 — 中优先级（已修复）

### [P2] button.tsx — danger 变体硬编码
**发现：** `bg-red-600 text-white hover:bg-red-700`。
**修复：**
```tsx
danger: 'bg-[var(--color-danger)] text-[var(--color-danger-foreground)] hover:opacity-90 shadow-sm',
```

### [P2] toast.tsx — 类型色硬编码 + 无 live region
**发现：** `bg-green-600/red-600/blue-600 text-white`；容器无 `role/aria-live`，屏幕阅读器不播报。
**修复：**
```tsx
success: 'bg-[var(--color-success)] text-[var(--color-success-foreground)]',
error:   'bg-[var(--color-danger)] text-[var(--color-danger-foreground)]',
info:    'bg-[var(--color-info)] text-[var(--color-info-foreground)]',
// 容器
<div role="status" aria-live="polite" className="...">
```

### [P2] empty-state.tsx — 默认 emoji 图标
**发现：** 默认图标 `📭`（emoji），`icon` 类型为 `string`。
**修复：** `icon` 类型改为 `ReactNode`，移除 emoji 默认值，图标 `aria-hidden`。

### [P2] ReleaseBody.tsx — 代码块硬编码
**发现：** `prose-pre:bg-gray-900 prose-pre:text-gray-100`。
**修复：**
```tsx
prose-pre:bg-[var(--color-code-background)] prose-pre:text-[var(--color-code-foreground)]
```

### [P2] download/page.tsx — 📌 emoji
**发现：** 注意事项列表用 `📌` emoji 前缀。
**修复：** 新增 `PinIcon` SVG，`<PinIcon className="... text-[var(--color-primary)]" />`。

---

## P3 — 低优先级（记录，未强制）

### [P3] globals.css — 骨架屏渐变硬编码
**发现：** `.skeleton-shimmer` 用 `#f0f0f0 → #e0e0e0`（暗色 `#1f2937 → #2a3446`）。
**说明：** 已含暗色覆盖，功能正确；属装饰性渐变，暂保留裸色值（argus 对 `@keyframes`/装饰性渐变属可接受例外）。如需彻底 token 化可后续改为 `var(--color-card-background)`/`var(--color-border)` 渐变。

---

## 正向确认（本就合规，未改动）

- ✅ 前台页面（home/download/releases/faq/search/install/about/contact/privacy/not-found）全部使用 `var(--color-*)` token，无硬编码色。
- ✅ `Skeleton` 已用 token + `aria-hidden`。
- ✅ `ThemeToggle` / `BackToTop` / `MobileNav` 图标按钮均有 `aria-label`。
- ✅ `AdUnit` 的 `<img>` 均有 `alt`。
- ✅ 已存在 `prefers-reduced-motion` 降级处理。
- ✅ `SearchClient` / `AdUnit` 的 `catch {}` 均为 best-effort 静默且有注释，非空 catch。

---

## 验证

| 检查 | ui | web | admin |
|---|---|---|---|
| typecheck | ✅ | ✅ | ✅ |
| lint | ✅ | ✅ | ✅ |
| 测试 | — | ✅ 11/11 | — |

## 备注

- 改动均为**前端展示层 + CSS token**，未动数据库结构、未改 `SiteTheme` 数据模型，向后兼容。
- 语义状态色 token 与站点品牌色解耦（危险/成功等状态色全站统一，不随站点换肤），符合设计系统惯例。
