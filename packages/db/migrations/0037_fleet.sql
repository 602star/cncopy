CREATE TABLE `directory_sites` (
	`site_id` integer PRIMARY KEY NOT NULL,
	`listed` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `import_rows` (
	`batch` text NOT NULL,
	`line` integer NOT NULL,
	`input` text NOT NULL,
	`state` text NOT NULL,
	`detail` text NOT NULL,
	`fingerprint` text NOT NULL,
	`site_id` integer,
	`updated` integer NOT NULL,
	PRIMARY KEY(`batch`, `line`)
);
--> statement-breakpoint
CREATE INDEX `import_state` ON `import_rows` (`batch`,`state`,`line`);--> statement-breakpoint
CREATE INDEX `import_time` ON `import_rows` (`updated`);--> statement-breakpoint
CREATE TABLE `project_policy` (
	`project_id` integer PRIMARY KEY NOT NULL,
	`tier` text DEFAULT 'normal' NOT NULL,
	`providers` text DEFAULT '[]' NOT NULL,
	`history_before` integer,
	`history_pending` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `rollout_sites` (
	`site_id` integer PRIMARY KEY NOT NULL,
	`batch` text NOT NULL,
	`state` text NOT NULL,
	`detail` text NOT NULL,
	`updated` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `work_items` (
	`project_id` integer NOT NULL,
	`kind` text NOT NULL,
	`detail` text NOT NULL,
	`owner` text,
	`opened` integer NOT NULL,
	`resolved` integer,
	PRIMARY KEY(`project_id`, `kind`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `work_open` ON `work_items` (`resolved`,`kind`,`opened`);--> statement-breakpoint
CREATE INDEX `distributions_by_status` ON `asset_distributions` (`type`,`status`,`project_id`,`pan_health`);--> statement-breakpoint
CREATE INDEX `releases_global_date` ON `releases` (`published_at`,`id`);--> statement-breakpoint
CREATE INDEX `releases_preferred` ON `releases` (`project_id`,`draft`,`prerelease`,`published_at` DESC,`id` DESC,`status`);
--> statement-breakpoint
DROP TRIGGER release_published;
--> statement-breakpoint
CREATE TRIGGER release_published AFTER UPDATE OF status ON releases
WHEN new.status='ACTIVE' AND old.status<>'ACTIVE' AND new.draft=0 AND new.prerelease=0 AND new.upstream_missing=0
  AND NOT EXISTS (SELECT 1 FROM project_policy WHERE project_id=new.project_id AND history_pending=1 AND new.published_at<history_before)
BEGIN
  INSERT INTO asset_distributions(project_id,type,provider,status,created_at,updated_at)
    SELECT new.project_id,'PAN','NONE','PENDING',unixepoch(),unixepoch()
    WHERE NOT EXISTS (SELECT 1 FROM project_policy WHERE project_id=new.project_id)
    AND (NOT EXISTS (SELECT 1 FROM sites WHERE project_id=new.project_id) OR EXISTS (
      SELECT 1 FROM sites s LEFT JOIN site_rules r ON s.id=r.site_id WHERE s.project_id=new.project_id AND s.status<>'DISABLED' AND coalesce(r.pan,1)=1))
    AND NOT EXISTS (SELECT 1 FROM asset_distributions WHERE project_id=new.project_id AND type='PAN');
  INSERT INTO asset_distributions(project_id,type,provider,status,created_at,updated_at)
    SELECT p.project_id,'PAN',j.value,'PENDING',unixepoch(),unixepoch()
    FROM project_policy p,json_each(p.providers) j
    WHERE p.project_id=new.project_id AND EXISTS (SELECT 1 FROM sites s LEFT JOIN site_rules r ON r.site_id=s.id WHERE s.project_id=p.project_id AND s.status<>'DISABLED' AND coalesce(r.pan,1)=1)
    AND NOT EXISTS (SELECT 1 FROM asset_distributions d WHERE d.type='PAN' AND d.provider=j.value AND d.project_id=p.project_id);
  INSERT OR REPLACE INTO index_submissions(site_id,release_id)
    SELECT id,new.id FROM sites WHERE project_id=new.project_id AND status='ACTIVE';
END;
