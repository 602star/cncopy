'use client';

import { useId, useState } from 'react';
import { Button, Input, Modal, Select, showToast } from '@cncopy/ui';
import { apiPost } from '@/lib/api-client';
import {
  MAX_GROUP_LENGTH,
  MAX_TAG_LENGTH,
  MAX_TAGS,
  parseTags,
} from '@/lib/project-classification';

interface Choices {
  groups: string[];
  tags: string[];
}

export function tagError(text: string) {
  const tags = parseTags(text);
  if (tags.length > MAX_TAGS) return `最多添加 ${MAX_TAGS} 个标签`;
  if (tags.some((tag) => tag.length > MAX_TAG_LENGTH))
    return `每个标签最多 ${MAX_TAG_LENGTH} 个字符`;
}

export function ClassificationFields({
  choices,
  group,
  tags,
  onGroup,
  onTags,
}: {
  choices: Choices;
  group: string;
  tags: string;
  onGroup?: (name: string) => void;
  onTags?: (text: string) => void;
}) {
  const id = useId();
  const selected = parseTags(tags);
  const suggestions = choices.tags.filter((tag) => !selected.includes(tag));
  const prefix = tags.slice(
    0,
    Math.max(tags.lastIndexOf(','), tags.lastIndexOf('，'), tags.lastIndexOf('、')) + 1,
  );
  return (
    <>
      {onGroup && (
        <div>
          <Input
            label="项目分组"
            id={id + '-group'}
            list={id}
            value={group}
            maxLength={MAX_GROUP_LENGTH}
            onChange={(e) => onGroup(e.target.value)}
            placeholder="输入或选择分组"
          />
          <datalist id={id}>
            {choices.groups.map((name) => (
              <option key={name} value={name} />
            ))}
          </datalist>
        </div>
      )}
      {onTags && (
        <div>
          <Input
            label="项目标签"
            id={id + '-tags'}
            list={id + '-tag-options'}
            value={tags}
            error={tagError(tags)}
            onChange={(e) => onTags(e.target.value)}
            placeholder="多个标签用逗号分隔"
          />
          <datalist id={id + '-tag-options'}>
            {suggestions.map((tag) => (
              <option key={tag} value={prefix + tag} />
            ))}
          </datalist>
          <div className="mt-2 flex flex-wrap gap-1">
            {suggestions.slice(0, 8).map((tag) => (
              <button
                type="button"
                key={tag}
                className="rounded-md bg-[var(--color-info-soft)] px-2 py-1 text-xs text-[var(--color-info-soft-foreground)]"
                onClick={() => onTags([...selected, tag].join('，'))}
              >
                + {tag}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

export function BatchClassification({
  ids,
  choices,
  onClose,
  onSaved,
}: {
  ids: number[];
  choices: Choices;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [action, setAction] = useState('group');
  const [group, setGroup] = useState('');
  const [tags, setTags] = useState('');
  const [saving, setSaving] = useState(false);
  const parsed = parseTags(tags);
  const invalid =
    action === 'group' ? !group.trim() : action !== 'clear' && (!parsed.length || !!tagError(tags));

  async function save() {
    setSaving(true);
    try {
      const change =
        action === 'group' || action === 'clear'
          ? { action: 'group', group_name: action === 'clear' ? null : group }
          : { action, tags: parsed };
      await apiPost('/api/projects/batch-classification', { ids, ...change });
      showToast(`已整理 ${ids.length} 个项目`, 'success');
      onSaved();
    } catch {
      // apiPost 已显示错误，保留输入供修正。
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => {
        if (!saving) onClose();
      }}
      closable={!saving}
      title={`批量整理 · ${ids.length} 个项目`}
      description="站点和域名会自动跟随。添加或移除标签时会保留其他标签。"
      footer={
        <>
          <Button variant="ghost" disabled={saving} onClick={onClose}>
            取消
          </Button>
          <Button loading={saving} disabled={invalid} onClick={save}>
            应用到所选项目
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Select
          label="批量操作"
          value={action}
          onChange={(e) => setAction(e.target.value)}
          options={[
            { value: 'group', label: '移入分组' },
            { value: 'clear', label: '移出分组' },
            { value: 'add', label: '添加标签' },
            { value: 'remove', label: '移除标签' },
          ]}
        />
        <ClassificationFields
          choices={choices}
          group={group}
          tags={tags}
          onGroup={action === 'group' ? setGroup : undefined}
          onTags={action === 'add' || action === 'remove' ? setTags : undefined}
        />
      </div>
    </Modal>
  );
}
