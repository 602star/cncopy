'use client';

import { useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Input,
  Modal,
  Pagination,
  Select,
  Table,
  showToast,
  type Column,
} from '@cncopy/ui';
import { ApiError, apiPost } from '@/lib/api-client';
import {
  MAX_GROUP_LENGTH,
  MAX_TAG_LENGTH,
  type Classification,
  type ManagedProject,
} from '@/lib/project-classification';
import { useDataTable } from '@/lib/use-data-table';
import { ErrorState } from '../_components/ErrorState';
import { SearchInput } from '../_components/SearchInput';
import { SegmentedControl } from '../_components/SegmentedControl';

type Entry = { name: string; projects: ManagedProject[] };
const verbs = { create: '新建', rename: '重命名', merge: '合并', delete: '删除' };
type Action = keyof typeof verbs;

function usage(entry: Entry) {
  const sites = entry.projects.reduce((n, p) => n + p.site_count, 0);
  const hosts = entry.projects.reduce((n, p) => n + p.host_count, 0);
  return `${entry.projects.length} 个项目 · ${sites} 个站点 · ${hosts} 个域名`;
}

export function ClassificationManager({
  projects,
  choices,
  onClose,
  onView,
  onReload,
  onChange,
  error,
}: {
  projects: ManagedProject[];
  choices: { groups: string[]; tags: string[] };
  onClose: () => void;
  onView: (item: Classification) => void;
  onReload: () => Promise<void>;
  onChange: (item: Classification, target?: string) => void;
  error: string | null;
}) {
  const [kind, setKind] = useState<Classification['kind']>('group');
  const [action, setAction] = useState<Action | null>(null);
  const [source, setSource] = useState<Entry | null>(null);
  const [input, setInput] = useState('');
  const [saving, setSaving] = useState(false);
  const group = kind === 'group';
  const label = group ? '分组' : '标签';
  const names = group ? choices.groups : choices.tags;
  const entries = useMemo(() => {
    const members = new Map(names.map((name) => [name, [] as ManagedProject[]]));
    for (const project of projects) {
      if (group) {
        if (project.group_name) members.get(project.group_name)?.push(project);
      } else {
        for (const tag of project.tags) members.get(tag)?.push(project);
      }
    }
    return names.map((name) => ({ name, projects: members.get(name)! }));
  }, [names, projects, group]);
  const table = useDataTable({
    data: entries,
    pageSize: 7,
    searchText: (item) => item.name,
    sortValue: (item, key) => (key === 'name' ? item.name : item.projects.length),
  });

  function start(next: Action, entry?: Entry) {
    setAction(next);
    setSource(entry ?? null);
    setInput(next === 'rename' && entry ? entry.name : '');
  }
  const value = input.trim();
  const destination = action === 'merge' ? entries.find((entry) => entry.name === value) : null;
  const combined =
    source && destination
      ? new Set([...source.projects, ...destination.projects].map((p) => p.id)).size
      : 0;
  const overlap = (source?.projects.length ?? 0) + (destination?.projects.length ?? 0) - combined;
  const duplicate = names.includes(value);
  const invalidName = !group && /[,，、]/.test(value);
  const nameError = invalidName
    ? '标签名称不能含逗号或顿号'
    : duplicate && value !== source?.name
      ? `该${label}已存在${source ? '，请使用合并' : ''}`
      : undefined;
  const invalid =
    action !== 'delete' &&
    (!value || value === source?.name || (action === 'merge' ? !duplicate : !!nameError));

  async function save() {
    if (saving || !action || invalid) return;
    const target = action === 'delete' || action === 'create' ? undefined : value;
    setSaving(true);
    try {
      const result = await apiPost<{ updated: number }>('/api/projects/classifications', {
        action,
        kind,
        name: source?.name ?? value,
        target,
        project_ids: source?.projects.map((p) => p.id),
      });
      if (source) onChange({ kind, name: source.name }, target);
      showToast(`已${verbs[action]}${label}，影响 ${result.updated} 个项目`, 'success');
      await onReload();
      table.setQuery(action === 'delete' ? table.query : '');
      setAction(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await onReload();
        setAction(null);
      }
    } finally {
      setSaving(false);
    }
  }

  const columns: Column<Entry>[] = [
    {
      key: 'name',
      header: label + '名称',
      sortable: true,
      render: (entry) => (
        <span className="break-all font-medium">{group ? entry.name : '#' + entry.name}</span>
      ),
    },
    {
      key: 'usage',
      header: '关联范围',
      sortable: true,
      render: (entry) =>
        entry.projects.length ? (
          <button
            type="button"
            className="text-left text-[var(--color-primary)] hover:underline"
            title="查看关联项目"
            onClick={() => onView({ kind, name: entry.name })}
          >
            {usage(entry)}
          </button>
        ) : (
          <Badge>未使用</Badge>
        ),
    },
    {
      key: 'actions',
      header: '操作',
      render: (entry) => (
        <div className="flex flex-wrap gap-1 whitespace-nowrap">
          <Button size="sm" variant="secondary" onClick={() => start('rename', entry)}>
            重命名
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={names.length < 2}
            onClick={() => start('merge', entry)}
          >
            合并
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="text-[var(--color-danger)]"
            onClick={() => start('delete', entry)}
          >
            删除
          </Button>
        </div>
      ),
    },
  ];

  return (
    <Modal
      open
      size={action ? 'md' : 'xl'}
      closable={!saving}
      onClose={() => {
        if (!saving) {
          if (action) setAction(null);
          else onClose();
        }
      }}
      title={action ? verbs[action] + label : '管理分组和标签'}
      description={!action ? '管理全部项目的分类。点击关联范围可查看对应项目。' : undefined}
      footer={
        action && (
          <>
            <Button variant="ghost" disabled={saving} onClick={() => setAction(null)}>
              取消
            </Button>
            <Button
              variant={action === 'delete' ? 'danger' : 'primary'}
              loading={saving}
              disabled={invalid}
              onClick={save}
            >
              确认{verbs[action]}
            </Button>
          </>
        )
      }
    >
      {action ? (
        <div className="space-y-4">
          {source && (
            <div className="rounded-md bg-[var(--color-background)] p-4 text-sm">
              <p className="break-all font-medium">
                {label}「{source.name}」
              </p>
              <p className="mt-2 text-[var(--color-muted-foreground)]">{usage(source)}</p>
              {source.projects.length > 0 && (
                <p className="mt-1 break-all text-xs text-[var(--color-muted-foreground)]">
                  {source.projects
                    .slice(0, 5)
                    .map((p) => p.name)
                    .join('、')}
                  {source.projects.length > 5 ? ' 等' : ''}
                </p>
              )}
            </div>
          )}
          {action === 'delete' ? (
            <p className="text-sm">
              {group ? '关联项目将移至「未分组」。' : '将从关联项目中移除此标签，保留其他标签。'}
              项目、站点和域名都会保留。
            </p>
          ) : action === 'merge' ? (
            <>
              <Select
                label={'合并到已有' + label}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                options={[
                  { value: '', label: '请选择目标' + label },
                  ...entries
                    .filter((e) => e.name !== source?.name)
                    .map((e) => ({
                      value: e.name,
                      label: e.name + '（' + e.projects.length + ' 个项目）',
                    })),
                ]}
              />
              <p className="text-sm text-[var(--color-muted-foreground)]">
                {destination && source ? (
                  <>
                    合并后「{destination.name}」将关联 {combined} 个项目。
                    {overlap > 0 && `其中 ${overlap} 个项目同时使用这两个标签，合并时会自动去重。`}
                  </>
                ) : (
                  <>合并后只保留目标{label}，关联站点和域名自动跟随。</>
                )}
                {destination && (
                  <>
                    原{label}「{source?.name}」将被移除。
                  </>
                )}
              </p>
            </>
          ) : (
            <>
              <Input
                label={action === 'rename' ? '新名称' : label + '名称'}
                value={input}
                error={nameError}
                maxLength={group ? MAX_GROUP_LENGTH : MAX_TAG_LENGTH}
                onChange={(e) => setInput(e.target.value)}
              />
              <p className="text-sm text-[var(--color-muted-foreground)]">
                {action === 'create'
                  ? '创建后可在项目编辑或批量整理中选用。'
                  : '所有关联项目、站点和域名将显示新名称。'}
              </p>
            </>
          )}
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={onReload} />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <SegmentedControl
              value={kind}
              options={[
                { value: 'group', label: `分组（${choices.groups.length}）` },
                { value: 'tag', label: `标签（${choices.tags.length}）` },
              ]}
              onChange={(next) => {
                setKind(next);
                table.reset();
              }}
            />
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                value={table.query}
                onChange={table.setQuery}
                placeholder={'搜索' + label}
              />
              <Button onClick={() => start('create')}>新建{label}</Button>
            </div>
          </div>
          <Table
            className="max-sm:[&_table]:block max-sm:[&_thead]:hidden max-sm:[&_tbody]:block max-sm:[&_tr]:block max-sm:[&_tr]:py-2 max-sm:[&_td]:block max-sm:[&_td]:py-1"
            columns={columns}
            data={table.rows}
            rowKey={(entry) => entry.name}
            emptyText={table.query ? '没有匹配的' + label : '暂无' + label}
            sortKey={table.sortKey ?? undefined}
            sortDir={table.sortDir}
            onSort={table.onSort}
          />
          <Pagination
            current={table.page}
            total={table.total}
            pageSize={table.pageSize}
            onChange={table.setPage}
            className="mt-4"
          />
        </>
      )}
    </Modal>
  );
}
