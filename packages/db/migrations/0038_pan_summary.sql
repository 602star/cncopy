CREATE TABLE `pan_summary` (
	`project_id` integer PRIMARY KEY NOT NULL,
	`pending` integer NOT NULL,
	`outdated` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);

-- 按项目失效。读取统计时在同一事务内只补算缺失项，避免逐文件聚合。
--> statement-breakpoint
CREATE TRIGGER pan_summary_asset_distributions_insert AFTER INSERT ON asset_distributions WHEN new.type='PAN'
BEGIN
  DELETE FROM pan_summary WHERE project_id=new.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_asset_distributions_update AFTER UPDATE OF project_id,type,status,provider,pan_health ON asset_distributions WHEN new.type='PAN' OR old.type='PAN'
BEGIN
  DELETE FROM pan_summary WHERE project_id=new.project_id OR project_id=old.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_asset_distributions_delete AFTER DELETE ON asset_distributions WHEN old.type='PAN'
BEGIN
  DELETE FROM pan_summary WHERE project_id=old.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_pan_uploads_insert AFTER INSERT ON pan_uploads
BEGIN
  DELETE FROM pan_summary WHERE project_id=(SELECT project_id FROM asset_distributions WHERE id=new.distribution_id);
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_pan_uploads_update AFTER UPDATE OF distribution_id,release_id ON pan_uploads
BEGIN
  DELETE FROM pan_summary WHERE project_id=(SELECT project_id FROM asset_distributions WHERE id=new.distribution_id) OR project_id=(SELECT project_id FROM asset_distributions WHERE id=old.distribution_id);
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_pan_uploads_delete AFTER DELETE ON pan_uploads
BEGIN
  DELETE FROM pan_summary WHERE project_id=(SELECT project_id FROM asset_distributions WHERE id=old.distribution_id);
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_releases_insert AFTER INSERT ON releases
BEGIN
  DELETE FROM pan_summary WHERE project_id=new.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_releases_update AFTER UPDATE OF project_id,status,draft,prerelease,published_at ON releases
BEGIN
  DELETE FROM pan_summary WHERE project_id=new.project_id OR project_id=old.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_releases_delete AFTER DELETE ON releases
BEGIN
  DELETE FROM pan_summary WHERE project_id=old.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_sites_insert AFTER INSERT ON sites
BEGIN
  DELETE FROM pan_summary WHERE project_id=new.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_sites_update AFTER UPDATE OF project_id,status ON sites
BEGIN
  DELETE FROM pan_summary WHERE project_id=new.project_id OR project_id=old.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_sites_delete AFTER DELETE ON sites
BEGIN
  DELETE FROM pan_summary WHERE project_id=old.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_site_rules_insert AFTER INSERT ON site_rules
BEGIN
  DELETE FROM pan_summary WHERE project_id=(SELECT project_id FROM sites WHERE id=new.site_id);
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_site_rules_update AFTER UPDATE OF site_id,pan ON site_rules
BEGIN
  DELETE FROM pan_summary WHERE project_id=(SELECT project_id FROM sites WHERE id=new.site_id) OR project_id=(SELECT project_id FROM sites WHERE id=old.site_id);
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_site_rules_delete AFTER DELETE ON site_rules
BEGIN
  DELETE FROM pan_summary WHERE project_id=(SELECT project_id FROM sites WHERE id=old.site_id);
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_project_policy_insert AFTER INSERT ON project_policy
BEGIN
  DELETE FROM pan_summary WHERE project_id=new.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_project_policy_update AFTER UPDATE OF project_id,providers ON project_policy
BEGIN
  DELETE FROM pan_summary WHERE project_id=new.project_id OR project_id=old.project_id;
END;
--> statement-breakpoint
CREATE TRIGGER pan_summary_project_policy_delete AFTER DELETE ON project_policy
BEGIN
  DELETE FROM pan_summary WHERE project_id=old.project_id;
END;
