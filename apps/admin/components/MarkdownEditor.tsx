'use client';

import { useRef, useState } from 'react';
import { showToast } from '@cncopy/ui';

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 轻量安全 Markdown → HTML 预览器（仅用于后台实时预览，无外部依赖，先转义再替换）。 */
function renderMarkdownPreview(md: string): string {
  const lines = md.split('\n');
  const out: string[] = [];
  let inCode = false;
  for (const raw of lines) {
    if (raw.trim().startsWith('```')) {
      out.push(inCode ? '</code></pre>' : '<pre class="overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-100"><code>');
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      out.push(`${escapeHtml(raw)}\n`);
      continue;
    }
    let line = escapeHtml(raw);
    line = line.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1" class="my-2 max-h-56 rounded border" />');
    line = line.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer" class="text-blue-600 underline">$1</a>');
    line = line.replace(/`([^`]+)`/g, '<code class="rounded bg-slate-100 px-1 py-0.5 text-xs">$1</code>');
    line = line.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    line = line.replace(/\*([^*]+)\*/g, '<em>$1</em>');

    if (line.startsWith('### ')) {
      out.push(`<h3 class="mt-3 mb-1 text-sm font-bold">${line.slice(4)}</h3>`);
    } else if (line.startsWith('## ')) {
      out.push(`<h2 class="mt-4 mb-1.5 text-base font-bold">${line.slice(3)}</h2>`);
    } else if (line.startsWith('# ')) {
      out.push(`<h1 class="mt-4 mb-2 text-lg font-bold">${line.slice(2)}</h1>`);
    } else if (line.startsWith('- ') || line.startsWith('* ')) {
      out.push(`<li class="ml-4 list-disc text-sm">${line.slice(2)}</li>`);
    } else if (line.trim() === '') {
      out.push('<div class="h-2"></div>');
    } else {
      out.push(`<p class="text-sm leading-relaxed">${line}</p>`);
    }
  }
  if (inCode) out.push('</code></pre>');
  return out.join('\n');
}

export function MarkdownEditor({
  value,
  onChange,
  onSaveShortcut,
  placeholder = 'Markdown 正文（支持 Ctrl/Cmd + S 保存）',
  rows = 12,
}: {
  value: string;
  onChange: (next: string) => void;
  onSaveShortcut?: () => void;
  placeholder?: string;
  rows?: number;
}) {
  const [preview, setPreview] = useState(true);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  async function handleImageUpload(file: File) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/content/upload-image', { method: 'POST', body: fd });
      const data = (await res.json().catch(() => null)) as { url?: string; message?: string } | null;
      if (!res.ok || !data?.url) {
        showToast(data?.message ?? '图片上传失败', 'error');
        return;
      }
      const snippet = `![${file.name.replace(/\.[^.]+$/, '')}](${data.url})`;
      const el = textareaRef.current;
      if (el) {
        const start = el.selectionStart ?? value.length;
        const end = el.selectionEnd ?? value.length;
        onChange(`${value.slice(0, start)}${snippet}${value.slice(end)}`);
      } else {
        onChange(`${value}\n${snippet}\n`);
      }
      showToast('图片已上传并插入 Markdown', 'success');
    } catch {
      showToast('图片上传网络错误', 'error');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-[var(--color-muted-foreground)]">
          支持 Markdown 语法 · 快捷键 <kbd className="rounded border border-[var(--color-border)] px-1">Ctrl/⌘+S</kbd> 保存
        </span>
        <div className="flex items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleImageUpload(f);
            }}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="rounded border border-[var(--color-border)] px-2.5 py-1 text-xs text-[var(--color-foreground)] hover:border-[var(--color-primary)] disabled:opacity-50"
          >
            {uploading ? '上传中…' : '上传图片'}
          </button>
          <button
            type="button"
            onClick={() => setPreview((v) => !v)}
            className="rounded border border-[var(--color-border)] px-2.5 py-1 text-xs text-[var(--color-foreground)] hover:border-[var(--color-primary)]"
          >
            {preview ? '仅编辑' : '双栏预览'}
          </button>
        </div>
      </div>

      <div className={preview ? 'grid gap-3 lg:grid-cols-2' : ''}>
        <textarea
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
              e.preventDefault();
              onSaveShortcut?.();
            }
          }}
          rows={rows}
          placeholder={placeholder}
          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-2 font-mono text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
        />
        {preview ? (
          <div
            className="max-h-80 overflow-y-auto rounded-md border border-[var(--color-border)] bg-[var(--color-background)] p-3 text-[var(--color-foreground)]"
            dangerouslySetInnerHTML={{
              __html: value.trim()
                ? renderMarkdownPreview(value)
                : '<p class="text-xs text-slate-400">实时预览区域…</p>',
            }}
          />
        ) : null}
      </div>
    </div>
  );
}
