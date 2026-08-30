'use client';

import { Button, Input, Modal } from '@cncopy/ui';
import type { SeoForm, Site } from './types';

export function SeoEditorModal({
  site,
  form,
  saving,
  onClose,
  onChange,
  onSave,
}: {
  site: Site | null;
  form: SeoForm | null;
  saving: boolean;
  onClose: () => void;
  onChange: (next: SeoForm) => void;
  onSave: () => void;
}) {
  return (
    <Modal
      open={!!site}
      onClose={onClose}
      title={`SEO / 分析配置 — ${site?.domain ?? ''}`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button loading={saving} onClick={onSave}>保存</Button>
        </>
      }
    >
      {form && (
        <div className="space-y-5">
          <div>
            <h3 className="mb-2 text-sm font-semibold text-gray-900">SEO 设置</h3>
            <div className="space-y-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.allowGptBot} onChange={(e) => onChange({ ...form, allowGptBot: e.target.checked })} />
                允许 GPTBot 抓取
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.allowOaiSearchBot} onChange={(e) => onChange({ ...form, allowOaiSearchBot: e.target.checked })} />
                允许 OAI-SearchBot 抓取
              </label>
              <div>
                <label className="mb-1 block text-sm font-medium text-gray-600">站点描述 (description)</label>
                <textarea value={form.description} onChange={(e) => onChange({ ...form, description: e.target.value })} rows={3} placeholder="站点 SEO 描述，留空使用默认" className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500" />
              </div>
            </div>
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold text-gray-900">分析 (Umami)</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="Umami Website ID" value={form.umamiWebsiteId} onChange={(e) => onChange({ ...form, umamiWebsiteId: e.target.value })} placeholder="留空禁用分析" />
              <Input label="Umami 脚本 URL" value={form.umamiScriptUrl} onChange={(e) => onChange({ ...form, umamiScriptUrl: e.target.value })} placeholder="https://cloud.umami.is/script.js" />
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
