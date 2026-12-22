'use client';

import { useState } from 'react';
import { Modal } from '@cncopy/ui';

export interface TrendPoint {
  at: string;
  value: number;
}

export interface TrendSeries {
  title: string;
  unit: string;
  color: string;
  points: TrendPoint[];
  decimals?: number;
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatVal(v: number, decimals = 2): string {
  return Number.isFinite(v) ? v.toFixed(decimals) : '—';
}

function statsOf(points: TrendPoint[]) {
  if (points.length === 0) return null;
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    sum += p.value;
    if (p.value < min) min = p.value;
    if (p.value > max) max = p.value;
  }
  return {
    count: points.length,
    latest: points[points.length - 1]!.value,
    avg: sum / points.length,
    min,
    max,
    firstAt: points[0]!.at,
    lastAt: points[points.length - 1]!.at,
  };
}

function buildPolyline(
  points: TrendPoint[],
  width: number,
  height: number,
  padX: number,
  padY: number,
): { path: string; coords: Array<{ x: number; y: number; point: TrendPoint }> } {
  if (points.length === 0) return { path: '', coords: [] };
  let min = Infinity;
  let max = -Infinity;
  for (const p of points) {
    if (p.value < min) min = p.value;
    if (p.value > max) max = p.value;
  }
  const span = max - min;
  const usableW = Math.max(1, width - padX * 2);
  const usableH = Math.max(1, height - padY * 2);
  const coords = points.map((point, idx) => {
    const x =
      points.length === 1 ? width / 2 : padX + (idx / (points.length - 1)) * usableW;
    const norm = span > 0 ? (point.value - min) / span : 0.5;
    const y = padY + (1 - norm) * usableH;
    return { x, y, point };
  });
  const path = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  return { path, coords };
}

export function TrendCard({
  series,
  onZoom,
}: {
  series: TrendSeries;
  onZoom: (series: TrendSeries) => void;
}) {
  const decimals = series.decimals ?? 2;
  const s = statsOf(series.points);
  const { path, coords } = buildPolyline(series.points, 280, 68, 4, 10);

  return (
    <div className="flex flex-col justify-between rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-4">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-[var(--color-foreground)]">{series.title}</span>
          <div className="flex items-center gap-2">
            <span className="font-data text-sm font-semibold text-[var(--color-foreground)]">
              {s ? `${formatVal(s.latest, decimals)} ${series.unit}` : '—'}
            </span>
            <button
              type="button"
              onClick={() => onZoom(series)}
              disabled={!s}
              className="rounded border border-[var(--color-border)] px-2 py-0.5 text-xs text-[var(--color-muted-foreground)] transition-colors hover:border-[var(--color-foreground)] hover:text-[var(--color-foreground)] disabled:opacity-40"
            >
              放大
            </button>
          </div>
        </div>
        <p className="mt-1 font-data text-[11px] text-[var(--color-muted-foreground)]">
          {s ? `${formatShortTime(s.firstAt)} → ${formatShortTime(s.lastAt)}` : '等待采样数据…'}
        </p>
      </div>

      <div className="my-3 h-[68px] w-full">
        {series.points.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded bg-[var(--color-background)] text-xs text-[var(--color-muted-foreground)]">
            暂无趋势样本
          </div>
        ) : (
          <svg
            viewBox="0 0 280 68"
            className="h-full w-full overflow-visible"
            preserveAspectRatio="none"
            role="img"
            aria-label={series.title}
          >
            <line
              x1="0"
              y1="66"
              x2="280"
              y2="66"
              stroke="var(--color-border)"
              strokeWidth="1"
            />
            {coords.length === 1 ? (
              <circle cx={coords[0]!.x} cy={coords[0]!.y} r="3" fill={series.color} />
            ) : (
              <polyline
                fill="none"
                stroke={series.color}
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={path}
              />
            )}
          </svg>
        )}
      </div>

      <div className="flex items-center justify-between text-[11px] text-[var(--color-muted-foreground)]">
        <span className="font-data">
          {s ? `样本 ${s.count} 个 · 均值 ${formatVal(s.avg, decimals)} ${series.unit}` : '样本 0 个'}
        </span>
        <span className="font-data">
          {s ? `峰值 ${formatVal(s.max, decimals)} ${series.unit}` : '峰值 —'}
        </span>
      </div>
    </div>
  );
}

export function TrendZoomModal({
  series,
  onClose,
}: {
  series: TrendSeries | null;
  onClose: () => void;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  if (!series) return null;

  const decimals = series.decimals ?? 2;
  const s = statsOf(series.points);
  const width = 680;
  const height = 240;
  const { path, coords } = buildPolyline(series.points, width, height, 12, 18);
  const activeCoord = hoverIdx !== null ? coords[hoverIdx] ?? null : null;

  return (
    <Modal open={!!series} onClose={onClose} title={`${series.title}（${series.unit}）`} size="lg">
      {s ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
              <p className="text-xs text-[var(--color-muted-foreground)]">最新值</p>
              <p className="mt-1 font-data text-base font-semibold">
                {formatVal(s.latest, decimals)} {series.unit}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
              <p className="text-xs text-[var(--color-muted-foreground)]">窗口均值</p>
              <p className="mt-1 font-data text-base font-semibold">
                {formatVal(s.avg, decimals)} {series.unit}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
              <p className="text-xs text-[var(--color-muted-foreground)]">峰值</p>
              <p className="mt-1 font-data text-base font-semibold">
                {formatVal(s.max, decimals)} {series.unit}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-3">
              <p className="text-xs text-[var(--color-muted-foreground)]">谷值 / 样本数</p>
              <p className="mt-1 font-data text-base font-semibold">
                {formatVal(s.min, decimals)} · {s.count}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--color-border)] bg-[var(--color-background)] p-4">
            <div className="mb-2 flex items-center justify-between font-data text-xs text-[var(--color-muted-foreground)]">
              <span>
                {formatShortTime(s.firstAt)} → {formatShortTime(s.lastAt)}
              </span>
              {activeCoord ? (
                <span className="font-semibold text-[var(--color-foreground)]">
                  {formatShortTime(activeCoord.point.at)} · {formatVal(activeCoord.point.value, decimals)}{' '}
                  {series.unit}
                </span>
              ) : (
                <span>悬停曲线查看单点数值</span>
              )}
            </div>
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="h-60 w-full"
              onMouseLeave={() => setHoverIdx(null)}
            >
              {[0.2, 0.5, 0.8].map((ratio) => (
                <line
                  key={ratio}
                  x1="12"
                  y1={height * ratio}
                  x2={width - 12}
                  y2={height * ratio}
                  stroke="var(--color-border)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
              ))}
              {coords.length === 1 ? (
                <circle cx={coords[0]!.x} cy={coords[0]!.y} r="4" fill={series.color} />
              ) : (
                <polyline
                  fill="none"
                  stroke={series.color}
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={path}
                />
              )}
              {activeCoord && (
                <>
                  <line
                    x1={activeCoord.x}
                    y1="10"
                    x2={activeCoord.x}
                    y2={height - 10}
                    stroke={series.color}
                    strokeOpacity="0.4"
                    strokeWidth="1"
                  />
                  <circle cx={activeCoord.x} cy={activeCoord.y} r="4.5" fill={series.color} />
                </>
              )}
              {coords.map((c, idx) => (
                <rect
                  key={c.point.at + idx}
                  x={Math.max(0, c.x - width / Math.max(1, coords.length) / 2)}
                  y="0"
                  width={Math.max(8, width / Math.max(1, coords.length))}
                  height={height}
                  fill="transparent"
                  onMouseEnter={() => setHoverIdx(idx)}
                />
              ))}
            </svg>
          </div>
        </div>
      ) : (
        <p className="text-sm text-[var(--color-muted-foreground)]">暂无数据</p>
      )}
    </Modal>
  );
}
