export interface Classification {
  kind: 'group' | 'tag';
  name: string;
}

export interface ProjectSummary {
  id: number;
  key: string;
  name: string;
  group_name: string | null;
  tags: string[];
}

export interface ManagedProject extends ProjectSummary {
  site_count: number;
  host_count: number;
}

export const MAX_GROUP_LENGTH = 48;
export const MAX_TAG_LENGTH = 24;
export const MAX_TAGS = 20;
export const MAX_BATCH = 200;

export function uniqueTags(tags: string[]) {
  return [...new Set(tags.map((tag) => tag.trim()).filter(Boolean))];
}

export function parseTags(text: string) {
  return uniqueTags(text.split(/[,，、\n]/));
}
