'use client';

import { Button, Input, Modal } from '@cncopy/ui';
import type { EditForm, Site } from './types';
import type { FieldErrors } from '@/lib/form-validation';

export function EditSiteModal({
  site,
  form,
  errors,
  saving,
  onClose,
  onChange,
  onSave,
}: {
  site: Site | null;
  form: EditForm | null;
  errors: FieldErrors;
  saving: boolean;
  onClose: () => void;
  onChange: (next: EditForm) => void;
  onSave: () => void;
}) {
  return (
    <Modal
      open={!!site}
      onClose={onClose}
      title={`编辑站点 — ${site?.domain ?? ''}`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button loading={saving} onClick={onSave}>保存</Button>
        </>
      }
    >
      {form && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="主域名" value={form.domain} error={errors.domain} onChange={(e) => onChange({ ...form, domain: e.target.value })} />
          <Input label="www 域名" value={form.www_domain} onChange={(e) => onChange({ ...form, www_domain: e.target.value })} placeholder="www.example.cn" />
          <Input label="下载域名" value={form.download_domain} onChange={(e) => onChange({ ...form, download_domain: e.target.value })} placeholder="dl.example.cn" />
          <Input label="中文名" value={form.name_zh} onChange={(e) => onChange({ ...form, name_zh: e.target.value })} />
          <Input label="品牌名" value={form.brand_name} onChange={(e) => onChange({ ...form, brand_name: e.target.value })} />
          <Input label="Locale" value={form.locale} onChange={(e) => onChange({ ...form, locale: e.target.value })} />
          <Input label="Logo URL" value={form.logo_url} onChange={(e) => onChange({ ...form, logo_url: e.target.value })} placeholder="https://…" />
          <p className="col-span-full border-t border-[var(--color-border)] pt-4 text-sm">顶部公告 · 清空正文即可下线，起止时间可留空（本地时间）</p>
          <Input label="公告正文" maxLength={240} value={form.message} onChange={e => onChange({ ...form, message: e.target.value })} />
          <Input label="跳转链接（可选）" error={errors.link} placeholder="https://…" value={form.link} onChange={e => onChange({ ...form, link: e.target.value })} />
          <Input type="datetime-local" label="开始时间" value={form.start} onChange={e => onChange({ ...form, start: e.target.value })} />
          <Input type="datetime-local" label="结束时间" error={errors.end} value={form.end} onChange={e => onChange({ ...form, end: e.target.value })} />
        </div>
      )}
    </Modal>
  );
}
