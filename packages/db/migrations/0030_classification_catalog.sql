CREATE TABLE `project_classifications` (
	`kind` text NOT NULL,
	`name` text NOT NULL,
	PRIMARY KEY(`kind`, `name`)
);
--> statement-breakpoint
INSERT INTO project_classifications (kind, name)
SELECT DISTINCT 'group', group_name FROM projects WHERE group_name IS NOT NULL AND group_name <> ''
UNION
SELECT 'tag', t.value FROM projects p, json_each(p.tags) t WHERE t.type = 'text' AND t.value <> '';
--> statement-breakpoint
-- 项目表单、批量整理及导入使用同一个目录。最后一次取消关联后保留空分类。
CREATE TRIGGER project_classifications_insert AFTER INSERT ON projects
BEGIN
  INSERT INTO project_classifications (kind, name)
    SELECT 'group', NEW.group_name WHERE NEW.group_name IS NOT NULL AND NEW.group_name <> ''
    UNION ALL SELECT 'tag', value FROM json_each(NEW.tags) WHERE type = 'text' AND value <> ''
    ON CONFLICT(kind, name) DO NOTHING;
END;
--> statement-breakpoint
CREATE TRIGGER project_classifications_update AFTER UPDATE OF group_name, tags ON projects
WHEN OLD.group_name IS NOT NEW.group_name OR OLD.tags IS NOT NEW.tags
BEGIN
  INSERT INTO project_classifications (kind, name)
    SELECT 'group', NEW.group_name WHERE NEW.group_name IS NOT NULL AND NEW.group_name <> ''
    UNION ALL SELECT 'tag', value FROM json_each(NEW.tags) WHERE type = 'text' AND value <> ''
    ON CONFLICT(kind, name) DO NOTHING;
END;
