'use client';

import { useState } from 'react';
import { Button, Modal } from '@cncopy/ui';
import { DEFAULT_THEME, type SiteTheme } from '@cncopy/ui/theme';
import { PRESET_THEMES } from './constants';
import { ThemePreview } from './ThemePreview';
import type { Site } from './types';

const COLOR_FIELDS: { key: keyof SiteTheme; label: string }[] = [
  { key: 'primary', label: '主色' },
  { key: 'primaryForeground', label: '主色文字' },
  { key: 'accent', label: '强调色' },
  { key: 'accentForeground', label: '强调文字' },
  { key: 'background', label: '背景色' },
  { key: 'cardBackground', label: '卡片背景' },
  { key: 'foreground', label: '文字色' },
  { key: 'mutedForeground', label: '次级文字' },
  { key: 'border', label: '边框色' },
];

interface ThemeEditorState {
  site: Site;
  theme: SiteTheme;
}

export function ThemeEditorModal({
  editor,
  saving,
  onClose,
  onChange,
  onSave,
}: {
  editor: ThemeEditorState | null;
  saving: boolean;
  onClose: () => void;
  onChange: (next: ThemeEditorState) => void;
  onSave: () => void;
}) {
  const [showMore, setShowMore] = useState(false);

  return (
    <Modal
      open={!!editor}
      onClose={onClose}
      title={`编辑主题 — ${editor?.site.domain ?? ''}`}
      size="xl"
    >
      {editor && (
        <div className="grid gap-6 lg:grid-cols-2">
          {/* 左侧:颜色编辑 */}
          <div>
            <div className="mb-4">
              <p className="mb-2 text-xs font-medium text-[var(--color-muted-foreground)]">预设方案</p>
              <div className="flex flex-wrap gap-2">
                {PRESET_THEMES.map((p) => (
                  <button
                    key={p.name}
                    onClick={() => onChange({ ...editor, theme: { ...p.colors } })}
                    className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                      editor.theme.primary === p.colors.primary
                        ? 'border-[var(--color-primary)] ring-1 ring-[var(--color-primary)]'
                        : 'border-[var(--color-border)] hover:bg-[var(--color-background)]'
                    }`}
                  >
                    <span className="inline-block h-3.5 w-3.5 rounded-full" style={{ backgroundColor: p.colors.primary }} />
                    {p.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {COLOR_FIELDS.slice(0, showMore ? COLOR_FIELDS.length : 4).map(({ key, label }) => (
                <div key={key}>
                  <label className="mb-1 block text-xs font-medium text-[var(--color-muted-foreground)]">{label}</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={String(editor.theme[key] ?? DEFAULT_THEME[key] ?? '')}
                      onChange={(e) =>
                        onChange({ ...editor, theme: { ...editor.theme, [key]: e.target.value } })
                      }
                      className="h-8 w-10 cursor-pointer rounded border border-[var(--color-border)] p-0"
                    />
                    <input
                      type="text"
                      value={String(editor.theme[key] ?? '')}
                      onChange={(e) =>
                        onChange({ ...editor, theme: { ...editor.theme, [key]: e.target.value } })
                      }
                      className="flex-1 rounded border border-[var(--color-border)] px-2 py-1 text-xs font-mono text-[var(--color-muted-foreground)]"
                    />
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowMore((v) => !v)}
              className="mt-3 text-xs text-[var(--color-primary)] hover:underline"
            >
              {showMore ? '收起高级颜色' : '展开更多颜色'}
            </button>
          </div>

          {/* 右侧:实时预览 */}
          <div>
            <ThemePreview theme={editor.theme} brand={editor.site.brand_name ?? editor.site.name_zh ?? editor.site.domain} />
          </div>
        </div>
      )}

      <div className="mt-5 flex justify-end gap-3">
        <Button variant="ghost" onClick={onClose}>取消</Button>
        <Button onClick={onSave} loading={saving}>保存主题</Button>
      </div>
    </Modal>
  );
}
