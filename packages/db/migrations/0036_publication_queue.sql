CREATE TABLE `index_submissions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`release_id` integer NOT NULL,
	`next_at` integer DEFAULT 0 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `index_submission_target` ON `index_submissions` (`site_id`,`release_id`);--> statement-breakpoint
CREATE INDEX `index_submission_due` ON `index_submissions` (`next_at`,`id`);--> statement-breakpoint
ALTER TABLE `release_checks` ADD `retries` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- 同步、上传补包、审核与定时发布均从草稿转为公开。与发布事务一同提交。
CREATE TRIGGER release_published AFTER UPDATE OF status ON releases
WHEN new.status='ACTIVE' AND old.status<>'ACTIVE' AND new.draft=0 AND new.prerelease=0 AND new.upstream_missing=0
BEGIN
  INSERT INTO asset_distributions(project_id,type,provider,status,created_at,updated_at)
    SELECT new.project_id,'PAN','NONE','PENDING',unixepoch(),unixepoch()
    WHERE NOT EXISTS (SELECT 1 FROM asset_distributions WHERE project_id=new.project_id AND type='PAN');
  INSERT OR REPLACE INTO index_submissions(site_id,release_id)
    SELECT id,new.id FROM sites WHERE project_id=new.project_id AND status='ACTIVE';
END;
--> statement-breakpoint
CREATE TRIGGER release_unpublished AFTER UPDATE OF status ON releases
WHEN old.status='ACTIVE' AND new.status<>'ACTIVE'
BEGIN
  DELETE FROM index_submissions WHERE release_id=new.id;
END;
--> statement-breakpoint
CREATE TRIGGER uploaded_asset_added AFTER INSERT ON release_assets WHEN new.github_asset_id IS NULL
BEGIN
  DELETE FROM pan_uploads WHERE release_id=new.release_id;
END;
--> statement-breakpoint
CREATE TRIGGER uploaded_asset_deleted AFTER DELETE ON release_assets
BEGIN
  DELETE FROM pan_uploads WHERE release_id=old.release_id;
END;
