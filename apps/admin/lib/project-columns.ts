import { projects } from '@cncopy/db';

/** 后台选择器只需要项目标识与分类。 */
export const projectColumns = {
  id: projects.id,
  key: projects.key,
  name: projects.name,
  group_name: projects.group_name,
  tags: projects.tags,
};
