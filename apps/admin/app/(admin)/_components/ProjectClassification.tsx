'use client';
import {useEffect} from 'react';

import { useState } from 'react';
import { Badge, Button, Select } from '@cncopy/ui';
import type { Classification, ProjectSummary } from '@/lib/project-classification';
import { useDataTable, type DataTableOptions } from '@/lib/use-data-table';

const collator = new Intl.Collator('zh-CN');

function sorted(values: string[]) {
  return [...new Set(values)].sort(collator.compare);
}

export function useProjectFilters(projects: ProjectSummary[], onChange: () => void) {
  const [group, setGroup] = useState('');
  const [tag, setTag] = useState('');
  const groups = sorted(projects.flatMap((p) => (p.group_name ? [p.group_name] : [])));
  const tags = sorted(projects.flatMap((p) => p.tags));

  // 最后一条记录移出当前分类时，仍显示当前筛选条件，避免下拉框误显示“全部”。
  if (group.startsWith('+') && !groups.includes(group.slice(1))) groups.push(group.slice(1));
  if (tag.startsWith('+') && !tags.includes(tag.slice(1))) tags.push(tag.slice(1));

  // 筛选值带前缀，避免真实分组名与“未分组”哨兵冲突。
  function matches(p: ProjectSummary | undefined) {
    if (group && (group === '-' ? p?.group_name !== null : p?.group_name !== group.slice(1)))
      return false;
    if (tag && (tag === '-' ? p?.tags.length !== 0 : !p?.tags.includes(tag.slice(1)))) return false;
    return true;
  }

  const controls = (
    <>
      <Select
        aria-label="按项目分组筛选"
        className="max-w-52"
        value={group}
        onChange={(e) => {
          setGroup(e.target.value);
          onChange();
        }}
        options={[
          { value: '', label: '全部分组' },
          { value: '-', label: '未分组' },
          ...groups.map((name) => ({
            value: '+' + name,
            label: ['全部分组', '未分组'].includes(name) ? `分组「${name}」` : name,
          })),
        ]}
      />
      <Select
        aria-label="按项目标签筛选"
        className="max-w-52"
        value={tag}
        onChange={(e) => {
          setTag(e.target.value);
          onChange();
        }}
        options={[
          { value: '', label: '全部标签' },
          { value: '-', label: '无标签' },
          ...tags.map((name) => ({
            value: '+' + name,
            label: ['全部标签', '无标签'].includes(name) ? `标签「${name}」` : name,
          })),
        ]}
      />
    </>
  );
  return {
    group,
    tag,
    setGroup,
    setTag,
    matches,
    controls,
    groupName: group ? group.slice(1) : undefined,
    tagName: tag ? tag.slice(1) : undefined,
  };
}

export function useProjectTable<T>(
  { data, searchText, ...options }: DataTableOptions<T>,
  projectOf: (row: T) => ProjectSummary | undefined,
  clearSelection?: () => void,
) {
  const projects = [...new Set(data.map(projectOf).filter((p) => p !== undefined))];
  const { group, tag, setGroup, setTag, matches, controls } = useProjectFilters(projects, () =>
    setQuery(table.query),
  );
  const filtered = data.filter((row) => matches(projectOf(row)));
  const table = useDataTable({
    ...options,
    data: filtered,
    searchText: (row) => {
      const p = projectOf(row);
      return [
        searchText?.(row),
        p && '#' + p.id,
        p?.name,
        p?.key,
        p?.group_name,
        p?.tags.join(' '),
      ].join(' ');
    },
  });

  useEffect(()=>{
    const project=new URLSearchParams(location.search).get('project_id');
    if(project&&/^\d+$/.test(project))table.setQuery('#'+project);
  },[]);
  function setQuery(value: string) {
    clearSelection?.();
    table.setQuery(value);
  }

  function resetFilters() {
    setGroup('');
    setTag('');
    setQuery('');
  }

  function showClassification({ kind, name }: Classification) {
    setGroup(kind === 'group' ? '+' + name : '');
    setTag(kind === 'tag' ? '+' + name : '');
    setQuery('');
  }

  function followClassification({ kind, name }: Classification, target?: string) {
    const current = kind === 'group' ? group : tag;
    if (current === '+' + name) {
      const update = kind === 'group' ? setGroup : setTag;
      update(target ? '+' + target : '');
      setQuery(table.query);
    }
  }

  const filters = (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {controls}
      <span className="text-sm text-[var(--color-muted-foreground)]">共 {table.total} 条</span>
      {(group || tag || table.query) && (
        <Button size="sm" type="button" variant="ghost" onClick={resetFilters}>
          清空筛选
        </Button>
      )}
    </div>
  );
  return {
    ...table,
    group,
    tag,
    setQuery,
    filters,
    resetFilters,
    showClassification,
    followClassification,
  };
}

export function ProjectLabels({ project }: { project?: ProjectSummary }) {
  const [expanded, setExpanded] = useState(false);
  if (!project) return null;
  const visible = expanded ? project.tags : project.tags.slice(0, 2);
  return (
    <div className="mt-1 flex max-w-52 flex-wrap items-center gap-1 text-xs text-[var(--color-muted-foreground)]">
      {project.group_name ? (
        <Badge variant="info" className="break-all">
          {project.group_name}
        </Badge>
      ) : (
        <span>未分组</span>
      )}
      {visible.map((tag) => (
        <span key={tag} className="max-w-full truncate" title={tag}>
          #{tag}
        </span>
      ))}
      {project.tags.length > 2 && (
        <button
          type="button"
          aria-expanded={expanded}
          className="text-[var(--color-primary)] hover:underline"
          title={project.tags.join('、')}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '收起' : `+${project.tags.length - 2}`}
        </button>
      )}
    </div>
  );
}
