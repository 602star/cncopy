/**
 * 根据条目数量返回自适应的 Tailwind 网格列数类，避免卡片较少或不能整除时出现大块空白。
 *
 * 注意：所有返回值均为静态字面量类名，确保 Tailwind JIT 扫描器能够完整收集。
 */
export function adaptiveGridCols(count: number, maxCols: 2 | 3 | 4 = 4): string {
  if (count <= 1) return 'grid-cols-1';
  if (maxCols === 2 || count === 2) return 'sm:grid-cols-2';
  if (maxCols === 3 || count === 3) return 'sm:grid-cols-2 lg:grid-cols-3';
  if (count === 4 || count % 4 === 0) return 'sm:grid-cols-2 lg:grid-cols-4';
  if (count % 3 === 0) return 'sm:grid-cols-2 lg:grid-cols-3';
  return count % 4 >= count % 3
    ? 'sm:grid-cols-2 lg:grid-cols-4'
    : 'sm:grid-cols-2 lg:grid-cols-3';
}

/**
 * 合作伙伴 Logo 墙自适应列数（移动端最多 2 列，桌面端按数量在 1–4 列间自适应）。
 */
export function adaptiveSponsorCols(count: number): string {
  if (count <= 1) return 'grid-cols-1';
  if (count === 2) return 'grid-cols-2';
  if (count === 3 || count % 3 === 0) return 'grid-cols-2 sm:grid-cols-3';
  if (count === 4 || count % 4 === 0) return 'grid-cols-2 sm:grid-cols-4';
  return count % 4 >= count % 3
    ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
    : 'grid-cols-2 sm:grid-cols-3';
}
