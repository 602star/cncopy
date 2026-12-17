'use client';
import { useState } from 'react';
import { Button, Card, Input, Select, showToast,Pagination } from '@cncopy/ui';
import { apiGet, apiPost, useApi } from '@/lib/api-client';
import { PageHeader } from '../_components/PageHeader';
import { ErrorState } from '../_components/ErrorState';

const labels = { ads: '广告', direct: '高速直连', github: 'GitHub', pan: '网盘' };
const keys = Object.keys(labels) as (keyof typeof labels)[];
type Overview = {total:number;
  sites: {
    id: number;
    domain: string;
    name: string;
    status: string;
    issues: string[];
    rules: Record<keyof typeof labels, boolean>;
  }[];
  projects: { id: number; name: string; key: string }[];
  day: string;
  summary: string[];
  state?: 'sending' | 'sent' | 'failed';
};
const unchanged = { ads: '', direct: '', github: '', pan: '' };
export default function Workspace() {
  const [page,go]=useState(1);
  const [ids, select] = useState<number[]>([]);
  const [query, search] = useState('');
  const [onlyIssues, filter] = useState(false);
  const {data,reload,error}=useApi(()=>apiGet<Overview>('/api/workspace?page='+page+'&q='+encodeURIComponent(query)+(onlyIssues?'&issues=1':'')),[page,query,onlyIssues]);
  const [input, setInput] = useState('');
  const [flags, setFlags] = useState(unchanged);
  const [notice, setNotice] = useState('');
  const [message, setMessage] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />;
  if (!data) return <p>正在读取站点与公开内容…</p>;
  const visible=data.sites;
  const changes: Record<string, unknown> = {};
  const details: string[] = [];
  if (notice) {
    changes.announcement = notice === 'clear' ? null : { text: message.trim() };
    details.push(notice === 'clear' ? '清空公告' : '替换公告为 ' + message);
  }
  if (title.trim()) {
    changes.title = title.trim();
    details.push('标题 ' + title);
  }
  if (description.trim()) {
    changes.description = description.trim();
    details.push('摘要 ' + description);
  }
  for (const k of keys)
    if (flags[k]) {
      changes[k] = flags[k] === 'on';
      details.push((flags[k] === 'on' ? '开启' : '关闭') + labels[k]);
    }
  const selected = data.sites.filter((row) => ids.includes(row.id));
  const create = input
    .trim()
    .split(/\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const [id, domain, name_zh, slug, ...rest] = line.split(/[,，]/).map((v) => v.trim());
      return { project_id: rest.length ? 0 : Number(id), domain, name_zh, slug: slug || undefined };
    });
  const invalid = create.findIndex(
    (row) => !data.projects.some((p) => p.id === row.project_id) || !row.domain || !row.name_zh,
  );
  async function submit(creating: boolean) {
    const summary = creating
      ? '创建 ' + create.length + ' 个草稿站点？\n' + create.map((r) => r.domain).join('\n')
      : '对 ' +
        selected.length +
        ' 个站点立即生效？\n' +
        details.join('，') +
        '\n' +
        selected.map((s) => s.domain).join('\n');
    if (!confirm(summary)) return;
    setBusy(true);
    try {
      const result = await apiPost<{ count: number }>(
        '/api/workspace',
        creating ? { create } : { ids, changes },
      );
      showToast('已处理 ' + result.count + ' 个站点', 'success');
      if (creating) setInput('');
      else {
        select([]);
        setNotice('');
        setMessage('');
        setTitle('');
        setDescription('');
        setFlags(unchanged);
      }
      await reload();
    } catch {
      /* API 统一提示 */
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5">
      <PageHeader
        title="批量运营与 SEO"
        description="检查已发布内容，按站点调整公告、搜索摘要、广告和下载入口。"
      />
      <Card>
        <div className="flex flex-wrap justify-between gap-2">
          <h2 className="font-semibold">运营日报 · {data.day}（北京时间）</h2>
          <a href="/settings" className="text-sm underline">
            {data.state
              ? { sent: '已发送', failed: '发送失败', sending: '发送中' }[data.state]
              : '尚未发送'}{' '}
            · 邮件设置
          </a>
        </div>
        <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
          {data.summary.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      </Card>
      <Card>
        <details>
          <summary className="cursor-pointer font-semibold">批量建站</summary>
          <p className="my-3 text-sm">
            每行填写项目 ID、主域名、站名、内容目录（可省略），用逗号分隔。一次最多 100
            站，创建后为草稿。
          </p>
          <p className="max-h-24 overflow-auto text-sm">
            {data.projects.map((p) => p.id + ' · ' + p.name).join('　')}
          </p>
          <textarea
            className="my-3 w-full rounded border bg-transparent p-3"
            aria-label="批量建站列表"
            rows={4}
            placeholder="1,app.example.com,软件中文站,app-zh"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          {invalid >= 0 && <p>请检查第 {invalid + 1} 行的项目和必填字段</p>}
          <Button
            disabled={busy || !create.length || invalid >= 0 || create.length > 100}
            onClick={() => submit(true)}
          >
            创建 {create.length} 个草稿站点
          </Button>
        </details>
      </Card>
      <Card>
        <div className="flex items-center gap-3 flex-wrap">
          <h2 className="font-semibold">站点检查 · {data.total}</h2>
          <Input
            placeholder="搜索域名或站名"
            value={query}
            onChange={(e) => {search(e.target.value);go(1);select([])}}
          />
          <label>
            <input
              type="checkbox"
              checked={onlyIssues}
              onChange={(e) => {filter(e.target.checked);go(1);select([])}}
            />{' '}
            仅看有问题的站点
          </label>
          <Button
            size="sm"
            variant="outline"
            disabled={visible.length > 100}
            onClick={() => select(visible.map((s) => s.id))}
          >
            选中本页
          </Button>
          <Button size="sm" variant="ghost" onClick={() => select([])}>
            清空选择
          </Button>
        </div>
        <Pagination current={page} total={data.total} pageSize={50} onChange={v=>{go(v);select([])}}/>
        <div className="my-3 max-h-96 overflow-auto text-sm">
          {visible.map((row) => (
            <div key={row.id} className="grid gap-2 border-t py-3 md:grid-cols-3">
              <label className="break-all">
                <input
                  type="checkbox"
                  checked={ids.includes(row.id)}
                  onChange={(e) =>
                    select(e.target.checked ? [...ids, row.id] : ids.filter((id) => id !== row.id))
                  }
                />{' '}
                {row.domain} · {row.status}
                <br />
                {row.name}
              </label>
              <p>
                已开通{' '}
                {keys
                  .filter((k) => row.rules[k])
                  .map((k) => labels[k])
                  .join('、')}
              </p>
              {row.issues.length ? (
                <details>
                  <summary className="cursor-pointer text-amber-600">
                    {row.issues.length} 项待完善
                  </summary>
                  <ul className="list-disc pl-4 break-all">
                    {row.issues.map((issue) => (
                      <li key={issue}>{issue}</li>
                    ))}
                  </ul>
                </details>
              ) : (
                <p>未发现问题</p>
              )}
            </div>
          ))}
        </div>
        <p className="text-xs">
          检查首页和教程标题、摘要、内容完整度及 Markdown
          站内页面链接。下载开关只控制入口，实际可用性取决于项目渠道。
        </p>
      </Card>
      <Card>
        <h2 className="font-semibold">批量修改 · 已选 {ids.length} 站（含筛选外）</h2>
        <p className="my-2 text-sm">
          SEO 留空保持原值，支持 {'{name}'} 和 {'{domain}'}。替换公告会移除原链接及时间限制。
        </p>
        <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
          <Input
            label="SEO 标题"
            value={title}
            maxLength={160}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Input
            label="SEO 摘要"
            value={description}
            maxLength={500}
            onChange={(e) => setDescription(e.target.value)}
          />
          <Select
            label="公告"
            value={notice}
            onChange={(e) => setNotice(e.target.value)}
            options={[
              { value: '', label: '保持原值' },
              { value: 'replace', label: '替换为长期公告' },
              { value: 'clear', label: '清空公告' },
            ]}
          />
          {notice === 'replace' ? (
            <Input
              label="公告正文"
              value={message}
              maxLength={240}
              onChange={(e) => setMessage(e.target.value)}
            />
          ) : (
            <span />
          )}
          {keys.map((k) => (
            <Select
              key={k}
              label={labels[k]}
              value={flags[k]}
              onChange={(e) => setFlags({ ...flags, [k]: e.target.value })}
              options={[
                { value: '', label: '保持原值' },
                { value: 'on', label: '开启' },
                { value: 'off', label: '关闭' },
              ]}
            />
          ))}
          <Button
            disabled={
              !ids.length ||
              ids.length > 100 ||
              !details.length ||
              (notice === 'replace' && !message.trim())
            }
            onClick={() => submit(false)}
          >
            核对并应用修改
          </Button>
        </fieldset>
      </Card>
    </div>
  );
}
