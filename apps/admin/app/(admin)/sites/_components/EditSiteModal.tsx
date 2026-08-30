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
        </div>
      )}
    </Modal>
  );
}
