'use client';

import { useEffect, useRef, useState } from 'react';
import {
  Button,
  ConfirmDialog,
  Pagination,
  Select,
  Table,
  Tabs,
  showToast,
  type Column,
} from '@cncopy/ui';
import { PAN_PROVIDER_LABELS } from '@cncopy/shared/enums';
import { apiDelete, apiGet, apiPost, messageForError, useApi } from '@/lib/api-client';
import { ProjectLabels, useProjectFilters } from '../_components/ProjectClassification';
import { SearchInput } from '../_components/SearchInput';
import { PageHeader } from '../_components/PageHeader';
import { ErrorState } from '../_components/ErrorState';
import { PanEditor } from './PanEditor';
import { BatchEditor } from './BatchEditor';
import { ProviderBadge, QuickShare, ShareCell, StatusCell, VersionCell } from './PanCells';
import {
  checkable,
  needsUpdate,
  problem,
  providers,
  ready,
  unused,
  type Distribution,
  type PanProject,
} from './model';

const tabs = [
  { key: 'all', label: '全部', match: () => true },
  { key: 'pending', label: '待上传', match: (d: Distribution) => d.status === 'PENDING' },
  { key: 'updates', label: '版本待更新', match: needsUpdate },
  { key: 'issues', label: '异常 / 待处理', match: problem },
  { key: 'ready', label: '已就绪', match: ready },
];
type Editor =
  | { kind: 'batch'; projectId?: number }
  | { kind: 'single'; item: Distribution | null; projectId?: number; completed?: number[] };
type Directory = {
  distributions: Distribution[];
  projects: PanProject[];
  ids: number[];
  page: number;
  total: number;
  counts: Record<string, number>;
};

function groupRows(rows: Distribution[]) {
  const groups = new Map<number, Distribution[]>();
  for (const row of rows) {
    const id = row.project_id ?? 0;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(row);
  }
  return groups;
}

export default function PanPage() {
  const [tab, setTab] = useState('all');
  const [provider, setProvider] = useState('');
  const [grouped, setGrouped] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Distribution | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [checking, setChecking] = useState<number[]>([]);
  const [query, search] = useState(''),
    [pageNo, setPage] = useState(1);
  const [sortKey, sort] = useState('id'),
    [sortDir, direction] = useState<'asc' | 'desc'>('asc');
  const { data: options } = useApi<{ projects: PanProject[] }>(
    () => apiGet('/api/pan-distributions?view=projects'),
    [],
  );
  const reset = () => {
    setPage(1);
    setSelectedIds([]);
  };
  const filters = useProjectFilters(options?.projects ?? [], reset);
  const [focus, setFocus] = useState('');
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.has('project_id')) search('#' + params.get('project_id'));
    if (params.has('pan')) setFocus(params.get('pan')!);
    const t = params.get('tab');
    if (t && tabs.some((x) => x.key === t)) setTab(t);
  }, []);
  const params = new URLSearchParams({
    tab,
    provider,
    grouped: String(grouped),
    group: filters.group,
    tag: filters.tag,
    page: String(pageNo),
    sort: sortKey,
    dir: sortDir,
    q: query,
    pan: focus,
  }).toString();
  const {
    data,
    loading,
    error: loadError,
    reload,
  } = useApi<Directory>(
    () => apiGet('/api/pan-distributions?' + params, { toast: false }),
    [params],
  );
  const dists = data?.distributions ?? [];
  const byProject = new Map((options?.projects ?? []).map((p) => [p.id, p]));
  for (const p of data?.projects ?? []) byProject.set(p.id, p);
  const projects = [...byProject.values()];
  const channels = groupRows(dists);
  const active = tabs.find((t) => t.key === tab)!;
  const byId = new Map(dists.map((d) => [d.id, d]));
  const rows = (data?.ids ?? []).flatMap((id) => byId.get(id) ?? []);
  const pageGroups = [...groupRows(rows).entries()];
  const total = data?.total ?? 0,
    page = data?.page ?? 1;
  const table = {
    query,
    setQuery: (q: string) => {
      search(q);
      reset();
    },
    sortKey,
    sortDir,
    onSort: (k: string) => {
      sort(k);
      direction(sortKey === k && sortDir === 'asc' ? 'desc' : 'asc');
      reset();
    },
    setPage,
    pageSize: grouped ? 5 : 15,
    filtered: rows,
    filters: filters.controls,
  };
  const pageIds = rows.filter(checkable).map((d) => d.id);
  const stored = useRef(new Map<number, Distribution>());
  useEffect(() => {
    for (const row of rows) if (selectedIds.includes(row.id)) stored.current.set(row.id, row);
  }, [data, selectedIds]);
  const visibleMap = new Map([...stored.current, ...byId]);
  const selectedRows = selectedIds
    .map((id) => visibleMap.get(id))
    .filter((d): d is Distribution => !!d);
  const selectedSet = new Set(selectedRows.map((d) => d.id));
  const selectedCheckableIds = selectedRows.filter(checkable).map((d) => d.id);
  const selectedConfirmable = selectedRows.filter((d) => needsUpdate(d) && !!d.release);

  function toggleOne(id: number) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }
  function toggleBatch(records: Distribution[]) {
    const ids = records.map((r) => r.id);
    const allSelected = ids.length > 0 && ids.every((id) => selectedSet.has(id));
    setSelectedIds((prev) =>
      allSelected ? prev.filter((id) => !ids.includes(id)) : [...new Set([...prev, ...ids])],
    );
  }
  async function runBulkConfirm() {
    if (!selectedConfirmable.length || bulkBusy) return;
    setBulkBusy(true);
    try {
      const res = await apiPost<{ updated: number }>(
        '/api/pan-distributions/bulk',
        {
          action: 'confirm',
          items: selectedConfirmable.map((d) => ({
            id: d.id,
            release_id: d.release!.id,
            revision: d.revision,
          })),
        },
        { toast: false },
      );
      showToast('已确认 ' + res.updated + ' 条渠道为最新版本', 'success');
      setSelectedIds([]);
      await reload();
    } catch (e) {
      showToast('批量确认失败。' + messageForError(e), 'error');
    } finally {
      setBulkBusy(false);
    }
  }
  async function runBulkDelete() {
    if (!selectedRows.length || bulkBusy) return;
    setBulkBusy(true);
    try {
      const res = await apiPost<{ deleted: number }>(
        '/api/pan-distributions/bulk',
        { action: 'delete', ids: selectedRows.map((d) => d.id) },
        { toast: false },
      );
      setBulkDeleteOpen(false);
      setSelectedIds([]);
      showToast('已删除 ' + res.deleted + ' 条渠道', 'success');
      await reload();
    } catch (e) {
      showToast('批量删除失败。' + messageForError(e), 'error');
    } finally {
      setBulkBusy(false);
    }
  }

  const opened = useRef(false);
  useEffect(() => {
    if (
      opened.current ||
      !data ||
      loading ||
      (!focus && new URLSearchParams(location.search).has('pan'))
    )
      return;
    opened.current = true;
    const params = new URLSearchParams(location.search);
    const key = params.get('tab');
    if (key && tabs.some((t) => t.key === key)) setTab(key);
    const id = Number(params.get('pan'));
    if (!id) return;
    const item = data.distributions.find((d) => d.id === id);
    if (item) setEditor({ kind: 'single', item });
    else showToast('对应网盘已删除', 'error');
  }, [data, loading, focus]);

  async function runCheck(ids: number[], afterSave = false) {
    if (!ids.length) return;
    setChecking((current) => [...current, ...ids]);
    try {
      const res = await apiPost<{
        checked: number;
        invalidCount: number;
        unknownCount: number;
        results: { reason: string; applied: boolean; health: string }[];
      }>('/api/pan-distributions/check', { ids }, { toast: false });
      const first = res.results[0];
      const prefix = afterSave ? '已保存。' : '';
      const message =
        ids.length === 1
          ? !first?.applied
            ? '链接已变化或不可检测，请刷新后重试'
            : first.reason
          : '已检测 ' +
            res.checked +
            ' 条，失效 ' +
            res.invalidCount +
            ' 条，待确认 ' +
            res.unknownCount +
            ' 条';
      showToast(
        prefix + message,
        res.invalidCount ? 'error' : res.unknownCount || !first?.applied ? 'info' : 'success',
      );
      await reload();
    } catch (e) {
      showToast((afterSave ? '已保存，检测失败。' : '检测失败。') + messageForError(e), 'error');
    } finally {
      setChecking((current) => current.filter((id) => !ids.includes(id)));
    }
  }
  async function remove() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiDelete('/api/pan-distributions/' + deleteTarget.id);
      setDeleteTarget(null);
      showToast('已删除', 'success');
      await reload();
    } catch {
      /* api-client 已提示 */
    } finally {
      setDeleting(false);
    }
  }

  // 按当前的搜索、筛选和排序连续处理（支持待上传、版本待更新、异常待处理），保存一条后从队列中移除。
  const item = editor?.kind === 'single' ? editor.item : null;
  const completed = editor?.kind === 'single' ? (editor.completed ?? []) : [];
  const queueMatcher =
    tab === 'pending' || tab === 'updates' || tab === 'issues'
      ? active.match
      : item?.status === 'PENDING'
        ? (d: Distribution) => d.status === 'PENDING'
        : item && needsUpdate(item)
          ? needsUpdate
          : item && problem(item)
            ? problem
            : null;
  const queue =
    item && queueMatcher
      ? table.filtered.filter((d) => queueMatcher(d) && !completed.includes(d.id))
      : [];
  const next =
    queue.length > 1
      ? queue[(queue.findIndex((d) => d.id === item?.id) + 1) % queue.length]
      : undefined;
  function saved(checks: number[], advance = false) {
    setEditor(
      advance && next && item
        ? { kind: 'single', item: next, completed: [...completed, item.id] }
        : null,
    );
    void reload();
    if (checks.length) void runCheck(checks, true);
  }
  function edit(row: Distribution) {
    setEditor({ kind: 'single', item: row });
  }
  function add(projectId?: number) {
    setEditor({ kind: 'single', item: null, projectId });
  }

  const columns: Column<Distribution>[] = [
    {
      key: 'id',
      header: 'ID',
      sortable: true,
      className: 'w-12 whitespace-nowrap max-lg:col-start-1 max-lg:row-start-2',
      render: (d) => <span className="text-xs text-[var(--color-muted-foreground)]">#{d.id}</span>,
    },
    {
      key: 'project',
      header: '项目 / 版本',
      sortable: true,
      className: 'lg:w-1/5 max-lg:col-start-2 max-lg:row-start-1',
      render: (d) => (
        <div className="min-w-0 break-all font-medium">
          {d.project_name ?? '#' + d.project_id}
          <ProjectLabels project={byProject.get(d.project_id!)} />
          <VersionCell row={d} edit={() => edit(d)} />
        </div>
      ),
    },
    {
      key: 'provider',
      header: '网盘',
      sortable: true,
      className: 'whitespace-nowrap lg:w-28 max-lg:col-start-2 max-lg:row-start-2',
      render: (d) => (
        <>
          <ProviderBadge provider={d.provider} />
          {grouped && <VersionCell row={d} edit={() => edit(d)} />}
        </>
      ),
    },
    {
      key: 'url',
      header: '分享链接',
      className: 'min-w-0 lg:min-w-44 max-lg:col-span-3 max-lg:row-start-3',
      render: (d) =>
        d.status === 'PENDING' ? (
          <QuickShare
            key={d.revision}
            row={d}
            distributions={channels.get(d.project_id!) ?? []}
            reload={reload}
          />
        ) : (
          <ShareCell row={d} />
        ),
    },
    {
      key: 'sort_order',
      header: '优先级',
      sortable: true,
      className:
        'whitespace-nowrap lg:w-20 max-lg:col-start-3 max-lg:row-start-2 max-lg:text-right',
      render: (d) => (
        <span className="text-xs text-[var(--color-muted-foreground)]">
          <span className="lg:hidden">优先级 </span>
          {d.sort_order || '—'}
        </span>
      ),
    },
    {
      key: 'status',
      header: '状态 / 检测',
      sortable: true,
      className: 'lg:w-44 whitespace-nowrap max-lg:col-start-3 max-lg:row-start-1',
      render: (d) => (
        <StatusCell row={d} busy={checking.includes(d.id)} check={() => void runCheck([d.id])} />
      ),
    },
    {
      key: 'actions',
      header: '操作',
      className: 'lg:w-40 max-lg:col-span-3 max-lg:row-start-4',
      render: (d) => (
        <div className="flex items-center gap-2 whitespace-nowrap max-lg:justify-end">
          <Button
            size="sm"
            variant={d.status === 'PENDING' ? 'primary' : 'secondary'}
            onClick={() => edit(d)}
          >
            {d.status === 'PENDING' ? '填链接' : '编辑'}
          </Button>
          {!grouped &&
            d.project_id &&
            unused(channels.get(d.project_id) ?? [], d.project_id).length > 0 && (
              <button
                aria-label={'添加其他网盘 · ' + d.project_name}
                title="添加其他网盘"
                className="rounded px-1 text-lg text-[var(--color-primary)] hover:bg-[var(--color-info-soft)]"
                onClick={() => add(d.project_id!)}
              >
                ＋
              </button>
            )}
          <button
            className="text-xs text-[var(--color-danger)] hover:underline"
            onClick={() => setDeleteTarget(d)}
          >
            删除
          </button>
        </div>
      ),
    },
  ];
  function list(records: Distribution[]) {
    const allChecked = records.length > 0 && records.every((r) => selectedSet.has(r.id));
    const someChecked = !allChecked && records.some((r) => selectedSet.has(r.id));
    const selectColumn: Column<Distribution> = {
      key: 'select',
      header: (
        <input
          type="checkbox"
          aria-label="全选当前列表"
          checked={allChecked}
          ref={(el) => {
            if (el) el.indeterminate = someChecked;
          }}
          onChange={() => toggleBatch(records)}
          className="h-4 w-4 cursor-pointer rounded border-[var(--color-border)] accent-[var(--color-primary)]"
        />
      ),
      className: 'w-9 whitespace-nowrap max-lg:col-start-1 max-lg:row-start-1',
      render: (d) => (
        <input
          type="checkbox"
          aria-label={'选择 ' + (d.project_name ?? '#' + d.project_id) + ' #' + d.id}
          checked={selectedSet.has(d.id)}
          onChange={() => toggleOne(d.id)}
          className="h-4 w-4 cursor-pointer rounded border-[var(--color-border)] accent-[var(--color-primary)]"
        />
      ),
    };
    return (
      <Table
        columns={[selectColumn, ...columns.filter((c) => !grouped || c.key !== 'project')]}
        data={records}
        rowClassName={(d) =>
          [
            d.pan_health === 'dead' || d.status === 'INVALID'
              ? 'shadow-[inset_3px_0_0_var(--color-danger)]'
              : '',
            selectedSet.has(d.id) ? 'bg-[var(--color-info-soft)]/50' : '',
          ]
            .filter(Boolean)
            .join(' ')
        }
        rowKey={(d) => String(d.id)}
        sortKey={table.sortKey ?? undefined}
        sortDir={table.sortDir}
        onSort={table.onSort}
        className="[&_td]:px-2.5 [&_th]:px-2.5 [&_th]:whitespace-nowrap max-lg:[&_thead]:hidden max-lg:[&_tbody_tr]:grid max-lg:[&_tbody_tr]:grid-cols-[auto_minmax(0,1fr)_auto] max-lg:[&_tbody_tr]:items-center max-lg:[&_tbody_tr]:gap-2 max-lg:[&_tbody_tr]:p-4 max-lg:[&_td]:p-0"
        emptyText={'暂无符合条件的记录'}
      />
    );
  }
  return (
    <div className="animate-fade-in">
      <PageHeader
        title="网盘分发管理"
        description="待上传行可粘贴分享文案，按回车确认。更新版本后可沿用原分享。"
        actions={
          <>
            <Button
              variant="secondary"
              disabled={!pageIds.length || checking.length > 0}
              onClick={() => void runCheck(pageIds)}
            >
              {checking.length ? '检测中…' : '检测本页链接'}
            </Button>
            <Button variant="secondary" onClick={() => add()}>
              新增网盘
            </Button>
            <Button disabled={!data} onClick={() => setEditor({ kind: 'batch' })}>
              批量分发
            </Button>
          </>
        }
      />
      <Tabs
        items={tabs.map((t) => ({
          key: t.key,
          label: t.label + ' (' + (data?.counts[t.key] ?? 0) + ')',
        }))}
        activeKey={tab}
        onChange={(key) => {
          setTab(key);
          setSelectedIds([]);
          table.setPage(1);
        }}
        className="mb-4 flex-wrap whitespace-nowrap max-sm:[&>button]:flex-auto max-sm:[&>button]:px-3 max-sm:[&>button]:text-xs"
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchInput
          value={table.query}
          onChange={table.setQuery}
          placeholder="搜索项目 / 网盘"
          className="max-sm:w-full max-sm:[&_input]:w-full"
        />
        <Select
          aria-label="按网盘类型筛选"
          value={provider}
          options={[
            { value: '', label: '全部网盘' },
            { value: 'NONE', label: '待选择' },
            ...providers,
          ]}
          onChange={(e) => {
            setProvider(e.target.value);
            setSelectedIds([]);
            table.setPage(1);
          }}
        />
        <div className="max-sm:order-last [&>div]:mb-0">{table.filters}</div>
        <div className="ml-auto inline-flex rounded-md border border-[var(--color-border)] bg-[var(--color-card-background)] p-1">
          {['平铺', '按项目分组'].map((label, i) => (
            <button
              key={label}
              aria-pressed={grouped === !!i}
              onClick={() => {
                setGrouped(!!i);
                setSelectedIds([]);
                table.setPage(1);
              }}
              className={
                'rounded px-3 py-1.5 text-sm ' +
                (grouped === !!i
                  ? 'bg-[var(--color-info-soft)] font-medium text-[var(--color-primary)]'
                  : 'text-[var(--color-muted-foreground)]')
              }
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {tab === 'updates' && (
        <p className="mb-4 text-sm text-[var(--color-muted-foreground)]">
          按最新公开稳定版核对，无稳定版时取预发布版。点版本标签确认单个渠道，或勾选多条批量确认。未确认的旧链接不受影响。
        </p>
      )}
      {selectedRows.length > 0 && (
        <div
          role="region"
          aria-label="批量操作"
          className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--color-primary)]/30 bg-[var(--color-info-soft)] px-3 py-2 text-sm"
        >
          <span className="font-medium text-[var(--color-primary)]">
            已选 {selectedRows.length} 条
          </span>
          {selectedRows.length < table.filtered.length && (
            <button
              type="button"
              onClick={() => setSelectedIds(table.filtered.map((d) => d.id))}
              className="text-xs text-[var(--color-primary)] hover:underline"
            >
              全选本页 ({table.filtered.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setSelectedIds([])}
            className="text-xs text-[var(--color-muted-foreground)] hover:underline"
          >
            清空
          </button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {selectedConfirmable.length > 0 && (
              <Button
                size="sm"
                loading={bulkBusy}
                disabled={bulkBusy || checking.length > 0}
                onClick={() => void runBulkConfirm()}
              >
                批量确认版本 ({selectedConfirmable.length})
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              disabled={!selectedCheckableIds.length || bulkBusy || checking.length > 0}
              onClick={() => void runCheck(selectedCheckableIds)}
            >
              {checking.length ? '检测中…' : `批量检测 (${selectedCheckableIds.length})`}
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={bulkBusy || checking.length > 0}
              onClick={() => setBulkDeleteOpen(true)}
            >
              批量删除 ({selectedRows.length})
            </Button>
          </div>
        </div>
      )}
      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void reload()} />
      ) : loading && !data ? (
        <Table columns={columns} data={[]} loading />
      ) : grouped && pageGroups.length ? (
        <div className="space-y-5">
          {pageGroups.map(([id, records]) => {
            const project = byProject.get(id),
              all = channels.get(id) ?? [],
              missing = unused(all, id);
            return (
              <section
                key={id}
                className="rounded-xl border border-[var(--color-border)] bg-[var(--color-card-background)] p-4"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="break-all font-semibold">
                      {project?.name}{' '}
                      <span className="text-sm font-normal text-[var(--color-muted-foreground)]">
                        {project?.release?.tag}
                      </span>
                    </h2>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {all
                        .filter((d) => d.provider !== 'NONE')
                        .map((d) => (
                          <ProviderBadge key={d.id} provider={d.provider} />
                        ))}
                      <span className="text-xs text-[var(--color-muted-foreground)]">
                        已配置 {providers.length - missing.length} / {providers.length}
                      </span>
                    </div>
                    {missing.length > 0 && (
                      <p className="mt-2 break-all text-xs text-[var(--color-muted-foreground)]">
                        未配置 · {missing.map((p) => p.label).join('、')}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {missing.length > 0 && (
                      <Button size="sm" variant="secondary" onClick={() => add(id)}>
                        ＋ 添加其他网盘
                      </Button>
                    )}
                    <Button size="sm" onClick={() => setEditor({ kind: 'batch', projectId: id })}>
                      批量分发
                    </Button>
                  </div>
                </div>
                {list(records)}
              </section>
            );
          })}
        </div>
      ) : (
        list(rows)
      )}
      <Pagination
        current={page}
        total={total}
        pageSize={table.pageSize}
        onChange={table.setPage}
        className="mt-4"
      />
      <p className="mt-4 text-xs text-[var(--color-muted-foreground)]">
        每 6 小时复查分享。页面可访问不代表文件和提取码已核实。条件相同时，优先级数字越小越靠前。
      </p>
      {editor?.kind === 'single' && (
        <PanEditor
          key={editor.item?.id ?? 'new-' + (editor.projectId ?? 0)}
          item={editor.item}
          initialProject={editor.projectId}
          hasNext={!!next}
          distributions={dists}
          projects={projects}
          onClose={() => setEditor(null)}
          onSaved={saved}
        />
      )}
      {editor?.kind === 'batch' && (
        <BatchEditor
          initialProject={editor.projectId}
          projects={projects}
          distributions={dists}
          onClose={() => setEditor(null)}
          onSaved={saved}
        />
      )}
      <ConfirmDialog
        open={!!deleteTarget}
        title="删除网盘渠道"
        message={
          deleteTarget
            ? '确定删除「' +
              PAN_PROVIDER_LABELS[deleteTarget.provider] +
              ' · ' +
              deleteTarget.project_name +
              '」吗？'
            : ''
        }
        confirmText="删除"
        loading={deleting}
        onConfirm={() => void remove()}
        onCancel={() => setDeleteTarget(null)}
      />
      <ConfirmDialog
        open={bulkDeleteOpen}
        title="批量删除网盘渠道"
        message={`确定删除已选中的 ${selectedRows.length} 条网盘渠道吗？删除后无法恢复。`}
        confirmText={`删除 ${selectedRows.length} 条`}
        loading={bulkBusy}
        onConfirm={() => void runBulkDelete()}
        onCancel={() => setBulkDeleteOpen(false)}
      />
    </div>
  );
}
