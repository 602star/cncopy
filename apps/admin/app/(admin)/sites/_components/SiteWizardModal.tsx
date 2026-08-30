'use client';

import { useState } from 'react';
import { Button, Input, Modal, Select } from '@cncopy/ui';
import { apiPost } from '@/lib/api-client';
import { validateFields, req, int, type FieldErrors } from '@/lib/form-validation';
import { EMPTY_WIZARD, PRESET_THEMES } from './constants';
import { ThemePreview } from './ThemePreview';
import type { ProjectOption, Site, WizardForm } from './types';

const STEPS = ['项目', '域名', '品牌', '确认'];

export function SiteWizardModal({
  open,
  projectsList,
  onClose,
  onCreated,
}: {
  open: boolean;
  projectsList: ProjectOption[];
  onClose: () => void;
  onCreated: (site: Site) => void;
}) {
  const [step, setStep] = useState(0);
  const [wizard, setWizard] = useState<WizardForm>(EMPTY_WIZARD);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [creating, setCreating] = useState(false);
  const [createdSite, setCreatedSite] = useState<Site | null>(null);

  function reset() {
    setStep(0);
    setWizard(EMPTY_WIZARD);
    setErrors({});
    setCreating(false);
    setCreatedSite(null);
  }

  function close() {
    reset();
    onClose();
  }

  function validateStep(s: number): FieldErrors {
    if (s === 0) return validateFields({ ...wizard }, [req('project_id', '项目'), int('project_id', '项目')]);
    if (s === 1) return validateFields({ ...wizard }, [req('domain', '主域名')]);
    return {};
  }

  function next() {
    const errs = validateStep(step);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setStep((s) => s + 1);
  }

  async function create() {
    const errs = validateStep(1);
    setErrors(errs);
    if (Object.keys(errs).length > 0) return;
    setCreating(true);
    try {
      const created = await apiPost<Site>('/api/sites', {
        project_id: Number(wizard.project_id),
        domain: wizard.domain,
        www_domain: wizard.www_domain || null,
        download_domain: wizard.download_domain || null,
        name_zh: wizard.name_zh || null,
        brand_name: wizard.brand_name || null,
        slug: wizard.slug || null,
        logo_url: wizard.logo_url || null,
        theme_json: wizard.theme,
      });
      setCreatedSite(created);
      onCreated(created);
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setCreating(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title="新建站点向导"
      description="分四步完成站点配置，可随时返回上一步修改。"
      size="lg"
      footerClassName="justify-between"
      footer={
        <>
          <div>{step > 0 && <Button variant="ghost" onClick={() => setStep((s) => s - 1)}>上一步</Button>}</div>
          <div className="flex gap-3">
            <Button variant="ghost" onClick={close}>取消</Button>
            {step < 3 ? (
              <Button onClick={next}>下一步</Button>
            ) : (
              <Button onClick={() => void create()} loading={creating}>创建站点</Button>
            )}
          </div>
        </>
      }
    >
      {createdSite ? (
        <div className="space-y-5">
          <div className="rounded-[var(--radius)] border border-[var(--color-success-soft)] bg-[var(--color-success-soft)] p-4">
            <p className="font-medium text-[var(--color-success-soft-foreground)]">站点「{createdSite.domain}」创建成功</p>
            <p className="mt-1 text-sm text-[var(--color-success-soft-foreground)]/80">
              建议立即运行健康检查，验证域名、HTTPS、SEO 与下载渠道是否就绪。
            </p>
          </div>
          <div className="flex justify-end gap-3">
            <Button variant="ghost" onClick={close}>稍后</Button>
            <Button onClick={() => { close(); onCreated(createdSite); }}>运行健康检查</Button>
          </div>
        </div>
      ) : (
        <>
          {/* 步骤指示器 */}
          <div className="mb-6 flex items-center">
            {STEPS.map((label, i) => (
              <div key={label} className="flex items-center">
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold ${
                    step >= i
                      ? 'bg-[var(--color-primary)] text-[var(--color-primary-foreground)]'
                      : 'bg-[var(--color-border)] text-[var(--color-muted-foreground)]'
                  }`}
                >
                  {i + 1}
                </span>
                <span className={`ml-2 text-sm ${step >= i ? 'font-medium text-[var(--color-foreground)]' : 'text-[var(--color-muted-foreground)]'}`}>
                  {label}
                </span>
                {i < STEPS.length - 1 && (
                  <span className={`mx-3 h-px w-10 ${step > i ? 'bg-[var(--color-primary)]' : 'bg-[var(--color-border)]'}`} />
                )}
              </div>
            ))}
          </div>

          {step === 0 && (
            <div className="space-y-4">
              <p className="text-sm text-[var(--color-muted-foreground)]">
                选择站点归属的项目（若项目尚未创建，请先到「项目管理」新建）。
              </p>
              <Select
                label="项目"
                value={wizard.project_id}
                error={errors.project_id}
                onChange={(e) => setWizard({ ...wizard, project_id: e.target.value })}
                options={[
                  { value: '', label: '请选择项目…' },
                  ...projectsList.map((p) => ({ value: String(p.id), label: `#${p.id} ${p.name} (${p.key})` })),
                ]}
              />
            </div>
          )}

          {step === 1 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="主域名" value={wizard.domain} error={errors.domain} onChange={(e) => setWizard({ ...wizard, domain: e.target.value })} required placeholder="example.cn" />
              <Input label="www 域名" value={wizard.www_domain} onChange={(e) => setWizard({ ...wizard, www_domain: e.target.value })} placeholder="www.example.cn" />
              <Input label="下载域名" value={wizard.download_domain} onChange={(e) => setWizard({ ...wizard, download_domain: e.target.value })} placeholder="dl.example.cn" />
              <Input label="Slug" value={wizard.slug} onChange={(e) => setWizard({ ...wizard, slug: e.target.value })} placeholder="my-site" />
              <Input label="中文名" value={wizard.name_zh} onChange={(e) => setWizard({ ...wizard, name_zh: e.target.value })} placeholder="示例中文站" />
              <Input label="品牌名" value={wizard.brand_name} onChange={(e) => setWizard({ ...wizard, brand_name: e.target.value })} placeholder="品牌展示名" />
            </div>
          )}

          {step === 2 && (
            <div className="space-y-5">
              <Input label="Logo URL" value={wizard.logo_url} onChange={(e) => setWizard({ ...wizard, logo_url: e.target.value })} placeholder="https://…/logo.png" />
              <div>
                <p className="mb-2.5 text-sm font-medium text-[var(--color-foreground)]">主题预设</p>
                <div className="flex flex-wrap gap-2">
                  {PRESET_THEMES.map((p) => (
                    <button
                      key={p.name}
                      onClick={() => setWizard({ ...wizard, theme: { ...p.colors } })}
                      className={`flex items-center gap-1.5 rounded-[var(--radius)] border px-2.5 py-1.5 text-xs transition-colors ${
                        wizard.theme.primary === p.colors.primary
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
              <div className="rounded-[var(--radius)] border border-[var(--color-border)] p-4">
                <ThemePreview theme={wizard.theme} brand={wizard.brand_name || wizard.name_zh || '站点品牌'} />
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-3 rounded-[var(--radius)] border border-[var(--color-border)] p-4">
              <h3 className="text-sm font-semibold text-[var(--color-foreground)]">确认信息</h3>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <dt className="text-[var(--color-muted-foreground)]">项目</dt>
                <dd className="text-[var(--color-foreground)]">{projectsList.find((p) => String(p.id) === wizard.project_id)?.name ?? `#${wizard.project_id}`}</dd>
                <dt className="text-[var(--color-muted-foreground)]">主域名</dt>
                <dd className="text-[var(--color-foreground)]">{wizard.domain || '—'}</dd>
                <dt className="text-[var(--color-muted-foreground)]">www</dt>
                <dd className="text-[var(--color-foreground)]">{wizard.www_domain || '—'}</dd>
                <dt className="text-[var(--color-muted-foreground)]">下载域</dt>
                <dd className="text-[var(--color-foreground)]">{wizard.download_domain || '—'}</dd>
                <dt className="text-[var(--color-muted-foreground)]">中文名</dt>
                <dd className="text-[var(--color-foreground)]">{wizard.name_zh || '—'}</dd>
                <dt className="text-[var(--color-muted-foreground)]">主题色</dt>
                <dd className="flex items-center gap-1.5">
                  <span className="inline-block h-3.5 w-3.5 rounded-full" style={{ backgroundColor: wizard.theme.primary }} />
                  <span className="font-data text-xs text-[var(--color-foreground)]">{wizard.theme.primary}</span>
                </dd>
              </dl>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
