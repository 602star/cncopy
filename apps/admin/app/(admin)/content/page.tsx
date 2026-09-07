'use client';

import { useEffect, useState } from 'react';
import { Card, Button, Input, Skeleton, Tabs, Select, showToast } from '@cncopy/ui';
import { apiGet, apiPost, apiPut } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';

interface Site {
  id: number; domain: string; slug: string | null; name_zh: string | null; status: string;
}

interface Content {
  home: { heroTitle: string; heroSubtitle: string; heroImage: string; features: { title: string; body: string; icon?: string }[] };
  download: { intro: string; notes: string[]; purchaseUrl: string };
  install: { intro: string; steps: { title: string; body: string }[] };
  faq: { q: string; a: string }[];
  about: { title: string; intro: string; body: string };
  privacy: { title: string; intro: string; body: string };
  contact: { title: string; intro: string; email: string; note: string };
  articles: { slug: string; title: string; description: string; body: string; keywords: string[]; publishedAt: string }[];
  releaseSummaries: { tag: string; summary: string }[];
}

type EditorTab = 'hero' | 'features' | 'download' | 'install' | 'faq' | 'articles' | 'releaseSummaries' | 'about' | 'privacy' | 'contact';

const TABS: { key: EditorTab; label: string }[] = [
  { key: 'hero', label: 'Hero 区域' },
  { key: 'features', label: '特性' },
  { key: 'download', label: '下载页' },
  { key: 'install', label: '安装页' },
  { key: 'faq', label: 'FAQ' },
  { key: 'articles', label: '教程' },
  { key: 'releaseSummaries', label: '版本摘要' },
  { key: 'about', label: '关于' },
  { key: 'privacy', label: '隐私政策' },
  { key: 'contact', label: '联系我们' },
];

/** 特性卡片可选图标键(与 web 端 ICON_MAP 对齐)。 */
const ICON_OPTIONS = [
  { value: '', label: '自动(按序循环)' },
  { value: 'download', label: '下载' },
  { value: 'shield', label: '安全' },
  { value: 'zap', label: '速度' },
  { value: 'rocket', label: '发布' },
  { value: 'star', label: '亮点' },
  { value: 'refresh', label: '更新' },
  { value: 'search', label: '搜索' },
  { value: 'smartphone', label: '移动端' },
  { value: 'database', label: '数据库' },
  { value: 'heart', label: '喜爱' },
  { value: 'lock', label: '锁定' },
  { value: 'image', label: '图片' },
  { value: 'code', label: '代码' },
];

export default function ContentPage() {
  const [sites, setSites] = useState<Site[]>([]);
  const [selectedSiteId, setSelectedSiteId] = useState<number | null>(null);
  const [content, setContent] = useState<Content | null>(null);
  const [tab, setTab] = useState<EditorTab>('hero');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [cloneSourceId, setCloneSourceId] = useState<number | null>(null);
  const [cloning, setCloning] = useState(false);
  const [previewing, setPreviewing] = useState(false);

  useEffect(() => {
    apiGet<{ sites: Site[] }>('/api/sites', { toast: false })
      .then((data) => {
        const list = data.sites ?? [];
        setSites(list);
        // 仅首次挂载时设定默认站点
        if (list.length > 0 && !selectedSiteId) setSelectedSiteId(list[0]!.id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!selectedSiteId) return;
    setLoading(true);
    setSaved(false);
    apiGet<Content>(`/api/sites/${selectedSiteId}/content`, { toast: false })
      .then((data) => setContent(data))
      .catch(() => setContent(null))
      .finally(() => setLoading(false));
  }, [selectedSiteId]);

  async function saveContent() {
    if (!selectedSiteId || !content) return;
    setSaving(true);
    setSaved(false);
    try {
      await apiPut(`/api/sites/${selectedSiteId}/content`, content);
      setSaved(true);
      showToast('内容已保存', 'success');
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setSaving(false);
    }
  }

  async function cloneFrom(sourceId: number) {
    if (!selectedSiteId || !sourceId || sourceId === selectedSiteId) return;
    setCloning(true);
    try {
      const data = await apiGet<Content>(`/api/sites/${sourceId}/content`, { toast: false });
      setContent(data);
      setSaved(false);
      showToast('已载入源站点内容,请检查后点击「保存内容」', 'success');
    } catch {
      // 错误 toast 已由 api-client 统一处理。
    } finally {
      setCloning(false);
    }
  }

  /** 签发临时预览令牌并新窗口打开站点预览(支持 DRAFT / DISABLED)。 */
  async function openPreview() {
    if (!selectedSiteId) return;
    setPreviewing(true);
    try {
      const data = await apiPost<{ token: string }>(
        '/api/preview-token',
        { siteId: selectedSiteId },
        { toast: false },
      );
      const port = process.env.NEXT_PUBLIC_WEB_PORT || '3000';
      const origin = `${window.location.protocol}//${window.location.hostname}:${port}`;
      window.open(`${origin}/?preview=${encodeURIComponent(data.token)}`, '_blank', 'noopener');
    } catch {
      showToast('生成预览链接失败', 'error');
    } finally {
      setPreviewing(false);
    }
  }

  function updateHome(field: string, value: string) {
    if (!content) return;
    setContent({ ...content, home: { ...content.home, [field]: value } });
  }

  function updateFeature(idx: number, field: 'title' | 'body' | 'icon', value: string) {
    if (!content) return;
    const features = [...content.home.features];
    const f = features[idx];
    if (!f) return;
    features[idx] = { title: f.title, body: f.body, icon: f.icon, [field]: value };
    setContent({ ...content, home: { ...content.home, features } });
  }

  function addFeature() {
    if (!content) return;
    setContent({ ...content, home: { ...content.home, features: [...content.home.features, { title: '', body: '', icon: '' }] } });
  }

  function removeFeature(idx: number) {
    if (!content) return;
    const features = content.home.features.filter((_, i) => i !== idx);
    setContent({ ...content, home: { ...content.home, features } });
  }

  function updateDownload(field: string, value: string) {
    if (!content) return;
    setContent({ ...content, download: { ...content.download, [field]: value } });
  }

  function updateNote(idx: number, value: string) {
    if (!content) return;
    const notes = [...content.download.notes];
    notes[idx] = value;
    setContent({ ...content, download: { ...content.download, notes } });
  }
  function addNote() { if (!content) return; setContent({ ...content, download: { ...content.download, notes: [...content.download.notes, ''] } }); }
  function removeNote(idx: number) { if (!content) return; setContent({ ...content, download: { ...content.download, notes: content.download.notes.filter((_, i) => i !== idx) } }); }

  function updateInstall(field: string, value: string) {
    if (!content) return;
    setContent({ ...content, install: { ...content.install, [field]: value } });
  }
  function updateStep(idx: number, field: 'title' | 'body', value: string) {
    if (!content) return;
    const steps = [...content.install.steps];
    const s = steps[idx];
    if (!s) return;
    steps[idx] = { title: s.title, body: s.body, [field]: value };
    setContent({ ...content, install: { ...content.install, steps } });
  }
  function addStep() { if (!content) return; setContent({ ...content, install: { ...content.install, steps: [...content.install.steps, { title: '', body: '' }] } }); }
  function removeStep(idx: number) { if (!content) return; setContent({ ...content, install: { ...content.install, steps: content.install.steps.filter((_, i) => i !== idx) } }); }

  function updateFaq(idx: number, field: 'q' | 'a', value: string) {
    if (!content) return;
    const faq = [...content.faq];
    const f = faq[idx];
    if (!f) return;
    faq[idx] = { q: f.q, a: f.a, [field]: value };
    setContent({ ...content, faq });
  }
  function addFaq() { if (!content) return; setContent({ ...content, faq: [...content.faq, { q: '', a: '' }] }); }
  function removeFaq(idx: number) { if (!content) return; setContent({ ...content, faq: content.faq.filter((_, i) => i !== idx) }); }

  function updateAbout(field: string, value: string) {
    if (!content) return;
    setContent({ ...content, about: { ...content.about, [field]: value } });
  }
  function updatePrivacy(field: string, value: string) {
    if (!content) return;
    setContent({ ...content, privacy: { ...content.privacy, [field]: value } });
  }
  function updateContact(field: string, value: string) {
    if (!content) return;
    setContent({ ...content, contact: { ...content.contact, [field]: value } });
  }

  function updateArticle(
    idx: number,
    field: 'slug' | 'title' | 'description' | 'body' | 'keywords' | 'publishedAt',
    value: string | string[],
  ) {
    if (!content) return;
    const articles = [...content.articles];
    const a = articles[idx];
    if (!a) return;
    articles[idx] = { ...a, [field]: value };
    setContent({ ...content, articles });
  }
  function addArticle() {
    if (!content) return;
    setContent({
      ...content,
      articles: [...content.articles, { slug: '', title: '', description: '', body: '', keywords: [], publishedAt: '' }],
    });
  }
  function removeArticle(idx: number) {
    if (!content) return;
    setContent({ ...content, articles: content.articles.filter((_, i) => i !== idx) });
  }

  function updateReleaseSummary(idx: number, field: 'tag' | 'summary', value: string) {
    if (!content) return;
    const releaseSummaries = [...content.releaseSummaries];
    const s = releaseSummaries[idx];
    if (!s) return;
    releaseSummaries[idx] = { tag: s.tag, summary: s.summary, [field]: value };
    setContent({ ...content, releaseSummaries });
  }
  function addReleaseSummary() {
    if (!content) return;
    setContent({ ...content, releaseSummaries: [...content.releaseSummaries, { tag: '', summary: '' }] });
  }
  function removeReleaseSummary(idx: number) {
    if (!content) return;
    setContent({ ...content, releaseSummaries: content.releaseSummaries.filter((_, i) => i !== idx) });
  }

  return (
    <div className="animate-fade-in">
      <PageHeader
        title="内容编辑"
        description="在线编辑站点中文内容 (Hero / 特性 / 下载 / 安装 / FAQ / 教程 / 版本摘要)"
        actions={
          <div className="flex flex-wrap items-center gap-3">
          {selectedSiteId && (
            <Button variant="ghost" loading={previewing} onClick={() => void openPreview()}>
              预览 ↗
            </Button>
          )}
          <Select
            value={String(selectedSiteId ?? '')}
            onChange={(e) => setSelectedSiteId(Number(e.target.value))}
            options={sites.map((s) => ({ value: String(s.id), label: `${s.domain} (${s.name_zh ?? s.slug ?? s.id})` }))}
          />
            <Button onClick={saveContent} loading={saving} disabled={!content}>
              {saved ? '已保存 ✓' : '保存内容'}
            </Button>
          </div>
        }
      />

      {selectedSiteId && sites.length > 1 && (
        <Card className="mb-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-[var(--color-muted-foreground)]">从其他站点复制内容:</span>
            <Select
              value={String(cloneSourceId ?? '')}
              onChange={(e) => setCloneSourceId(e.target.value ? Number(e.target.value) : null)}
              options={[
                { value: '', label: '选择源站点…' },
                ...sites
                  .filter((s) => s.id !== selectedSiteId)
                  .map((s) => ({ value: String(s.id), label: `${s.domain} (${s.name_zh ?? s.slug ?? s.id})` })),
              ]}
            />
            <Button
              size="sm"
              variant="secondary"
              loading={cloning}
              disabled={!cloneSourceId}
              onClick={() => cloneSourceId && void cloneFrom(cloneSourceId)}
            >
              载入并替换
            </Button>
            <span className="text-xs text-[var(--color-muted-foreground)]">载入后仍需点击「保存内容」才会生效</span>
          </div>
        </Card>
      )}

      {!selectedSiteId ? (
        <Card><p className="py-8 text-center text-[var(--color-muted-foreground)]">请选择一个站点</p></Card>
      ) : loading ? (
        <Card><div className="space-y-3" aria-busy="true">{Array.from({ length: 6 }).map((_, i) => (<Skeleton key={i} variant="rect" height="3rem" />))}</div></Card>
      ) : !content ? (
        <Card><p className="py-8 text-center text-[var(--color-muted-foreground)]">加载失败</p></Card>
      ) : (
        <>
          <Tabs items={TABS} activeKey={tab} onChange={(k) => setTab(k as EditorTab)} className="mb-4" />

          {/* Hero 编辑 */}
          {tab === 'hero' && (
            <Card>
              <h3 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">Hero 区域</h3>
              <div className="space-y-4">
                <Input label="Hero 标题" value={content.home.heroTitle} onChange={(e) => updateHome('heroTitle', e.target.value)} />
                <Input label="Hero 副标题" value={content.home.heroSubtitle} onChange={(e) => updateHome('heroSubtitle', e.target.value)} />
                <Input label="背景图 URL (可选)" value={content.home.heroImage} onChange={(e) => updateHome('heroImage', e.target.value)} placeholder="https://…" />
              </div>
            </Card>
          )}

          {/* Features 编辑 */}
          {tab === 'features' && (
            <Card>
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-semibold text-[var(--color-foreground)]">特性卡片</h3>
                <Button size="sm" variant="secondary" onClick={addFeature}>+ 添加</Button>
              </div>
              {content.home.features.length === 0 ? (
                <p className="py-4 text-center text-sm text-[var(--color-muted-foreground)]">暂无特性，点击"添加"创建</p>
              ) : (
                <div className="space-y-3">
                  {content.home.features.map((f, i) => (
                    <div key={i} className="flex gap-3 rounded-lg border border-[var(--color-border)] p-3">
                      <div className="flex-1 space-y-2">
                        <Input value={f.title} onChange={(e) => updateFeature(i, 'title', e.target.value)} placeholder="标题" />
                        <Input value={f.body} onChange={(e) => updateFeature(i, 'body', e.target.value)} placeholder="描述" />
                        <Select
                          value={f.icon ?? ''}
                          onChange={(e) => updateFeature(i, 'icon', e.target.value)}
                          options={ICON_OPTIONS}
                        />
                      </div>
                      <button onClick={() => removeFeature(i)} className="self-start rounded p-1 text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]">✕</button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* Download 编辑 */}
          {tab === 'download' && (
            <Card>
              <h3 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">下载页</h3>
              <div className="space-y-4">
                <Input label="介绍文字" value={content.download.intro} onChange={(e) => updateDownload('intro', e.target.value)} />
                <Input label="兑换码购买链接 (可选)" value={content.download.purchaseUrl} onChange={(e) => updateDownload('purchaseUrl', e.target.value)} placeholder="https://…（无兑换码时引导用户去购买）" />
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-sm font-medium text-[var(--color-muted-foreground)]">注意事项</p>
                    <Button size="sm" variant="secondary" onClick={addNote}>+ 添加</Button>
                  </div>
                  {content.download.notes.map((n, i) => (
                    <div key={i} className="mb-2 flex gap-2">
                      <Input value={n} onChange={(e) => updateNote(i, e.target.value)} placeholder="注意事项" />
                      <button onClick={() => removeNote(i)} className="self-center rounded p-1 text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]">✕</button>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          )}

          {/* Install 编辑 */}
          {tab === 'install' && (
            <Card>
              <h3 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">安装页</h3>
              <div className="space-y-4">
                <Input label="介绍文字" value={content.install.intro} onChange={(e) => updateInstall('intro', e.target.value)} />
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-sm font-medium text-[var(--color-muted-foreground)]">安装步骤</p>
                    <Button size="sm" variant="secondary" onClick={addStep}>+ 添加</Button>
                  </div>
                  {content.install.steps.map((s, i) => (
                    <div key={i} className="mb-3 flex gap-3 rounded-lg border border-[var(--color-border)] p-3">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--color-background)] text-xs font-bold text-[var(--color-muted-foreground)]">{i + 1}</span>
                      <div className="flex-1 space-y-2">
                        <Input value={s.title} onChange={(e) => updateStep(i, 'title', e.target.value)} placeholder="步骤标题" />
                        <Input value={s.body} onChange={(e) => updateStep(i, 'body', e.target.value)} placeholder="步骤说明" />
                      </div>
                      <button onClick={() => removeStep(i)} className="self-start rounded p-1 text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]">✕</button>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          )}

          {/* FAQ 编辑 */}
          {tab === 'faq' && (
            <Card>
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-semibold text-[var(--color-foreground)]">常见问题</h3>
                <Button size="sm" variant="secondary" onClick={addFaq}>+ 添加</Button>
              </div>
              {content.faq.length === 0 ? (
                <p className="py-4 text-center text-sm text-[var(--color-muted-foreground)]">暂无 FAQ，点击"添加"创建</p>
              ) : (
                <div className="space-y-3">
                  {content.faq.map((f, i) => (
                    <div key={i} className="flex gap-3 rounded-lg border border-[var(--color-border)] p-3">
                      <div className="flex-1 space-y-2">
                        <Input value={f.q} onChange={(e) => updateFaq(i, 'q', e.target.value)} placeholder="问题" />
                        <textarea
                          value={f.a}
                          onChange={(e) => updateFaq(i, 'a', e.target.value)}
                          placeholder="答案"
                          rows={3}
                          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-2 text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
                        />
                      </div>
                      <button onClick={() => removeFaq(i)} className="self-start rounded p-1 text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]">✕</button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* About 编辑 */}
          {tab === 'about' && (
            <Card>
              <h3 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">关于本站</h3>
              <div className="space-y-4">
                <Input label="标题" value={content.about.title} onChange={(e) => updateAbout('title', e.target.value)} />
                <Input label="简介" value={content.about.intro} onChange={(e) => updateAbout('intro', e.target.value)} />
                <div>
                  <label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">正文</label>
                  <textarea
                    value={content.about.body}
                    onChange={(e) => updateAbout('body', e.target.value)}
                    rows={8}
                    placeholder="关于本站的详细介绍，空行分段"
                    className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-2 text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
                  />
                </div>
              </div>
            </Card>
          )}

          {/* Privacy 编辑 */}
          {tab === 'privacy' && (
            <Card>
              <h3 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">隐私政策</h3>
              <div className="space-y-4">
                <Input label="标题" value={content.privacy.title} onChange={(e) => updatePrivacy('title', e.target.value)} />
                <Input label="简介" value={content.privacy.intro} onChange={(e) => updatePrivacy('intro', e.target.value)} />
                <div>
                  <label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">正文</label>
                  <textarea
                    value={content.privacy.body}
                    onChange={(e) => updatePrivacy('body', e.target.value)}
                    rows={8}
                    placeholder="隐私政策正文，空行分段"
                    className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-2 text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
                  />
                </div>
              </div>
            </Card>
          )}

          {/* Contact 编辑 */}
          {tab === 'contact' && (
            <Card>
              <h3 className="mb-4 text-base font-semibold text-[var(--color-foreground)]">联系我们</h3>
              <div className="space-y-4">
                <Input label="标题" value={content.contact.title} onChange={(e) => updateContact('title', e.target.value)} />
                <Input label="简介" value={content.contact.intro} onChange={(e) => updateContact('intro', e.target.value)} />
                <Input label="联系邮箱" value={content.contact.email} onChange={(e) => updateContact('email', e.target.value)} placeholder="contact@example.com" />
                <div>
                  <label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">备注</label>
                  <textarea
                    value={content.contact.note}
                    onChange={(e) => updateContact('note', e.target.value)}
                    rows={6}
                    placeholder="其他联系方式或说明"
                    className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-2 text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
                  />
                </div>
              </div>
            </Card>
          )}

          {/* Articles 编辑 */}
          {tab === 'articles' && (
            <Card>
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-semibold text-[var(--color-foreground)]">教程文章</h3>
                <Button size="sm" variant="secondary" onClick={addArticle}>+ 添加</Button>
              </div>
              <p className="mb-4 text-xs text-[var(--color-muted-foreground)]">
                教程用于覆盖长尾搜索词（如「XX 怎么装」「XX 对比 YY」），自动进 sitemap 与结构化数据。slug 只能用小写字母、数字、连字符。
              </p>
              {content.articles.length === 0 ? (
                <p className="py-4 text-center text-sm text-[var(--color-muted-foreground)]">暂无教程，点击“添加”创建</p>
              ) : (
                <div className="space-y-4">
                  {content.articles.map((a, i) => (
                    <div key={i} className="space-y-2 rounded-lg border border-[var(--color-border)] p-3">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-[var(--color-muted-foreground)]">#{i + 1}</span>
                        <div className="flex-1" />
                        <button onClick={() => removeArticle(i)} className="rounded p-1 text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]">✕</button>
                      </div>
                      <Input value={a.slug} onChange={(e) => updateArticle(i, 'slug', e.target.value)} placeholder="slug（如 docker-install）" />
                      <Input value={a.title} onChange={(e) => updateArticle(i, 'title', e.target.value)} placeholder="标题" />
                      <Input value={a.description} onChange={(e) => updateArticle(i, 'description', e.target.value)} placeholder="摘要（用于列表与 SEO 描述）" />
                      <Input
                        value={a.keywords.join(', ')}
                        onChange={(e) => updateArticle(i, 'keywords', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))}
                        placeholder="关键词（逗号分隔）"
                      />
                      <Input value={a.publishedAt} onChange={(e) => updateArticle(i, 'publishedAt', e.target.value)} placeholder="发布日期（YYYY-MM-DD，可空）" />
                      <div>
                        <label className="mb-1 block text-sm font-medium text-[var(--color-muted-foreground)]">正文（Markdown）</label>
                        <textarea
                          value={a.body}
                          onChange={(e) => updateArticle(i, 'body', e.target.value)}
                          rows={10}
                          placeholder="Markdown 正文"
                          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-2 text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {/* Release Summaries 编辑 */}
          {tab === 'releaseSummaries' && (
            <Card>
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-semibold text-[var(--color-foreground)]">版本中文摘要</h3>
                <Button size="sm" variant="secondary" onClick={addReleaseSummary}>+ 添加</Button>
              </div>
              <p className="mb-4 text-xs text-[var(--color-muted-foreground)]">
                为 GitHub Release 写一句话中文摘要，用于 release 详情页中文展示与 SEO description。tag 必须与真实 release tag 完全一致。
              </p>
              {content.releaseSummaries.length === 0 ? (
                <p className="py-4 text-center text-sm text-[var(--color-muted-foreground)]">暂无摘要，点击“添加”创建</p>
              ) : (
                <div className="space-y-3">
                  {content.releaseSummaries.map((s, i) => (
                    <div key={i} className="flex gap-3 rounded-lg border border-[var(--color-border)] p-3">
                      <div className="flex-1 space-y-2">
                        <Input value={s.tag} onChange={(e) => updateReleaseSummary(i, 'tag', e.target.value)} placeholder="版本 tag（如 v1.120.0）" />
                        <textarea
                          value={s.summary}
                          onChange={(e) => updateReleaseSummary(i, 'summary', e.target.value)}
                          placeholder="一句话中文摘要"
                          rows={2}
                          className="w-full rounded-md border border-[var(--color-border)] bg-[var(--color-card-background)] px-3 py-2 text-sm text-[var(--color-foreground)] placeholder:text-[var(--color-muted-foreground)] focus:border-[var(--color-primary)] focus:outline-none focus:ring-1 focus:ring-[var(--color-primary)]"
                        />
                      </div>
                      <button onClick={() => removeReleaseSummary(i)} className="self-start rounded p-1 text-[var(--color-danger)] hover:bg-[var(--color-danger-soft)]">✕</button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </>
      )}
    </div>
  );
}