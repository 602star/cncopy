CREATE TABLE `release_checks` (
	`url` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`checked_at` integer NOT NULL,
	`last_ok` integer,
	`next_at` integer NOT NULL,
	`lease_until` integer
);
--> statement-breakpoint
CREATE TABLE `sync_clocks` (
	`key` text PRIMARY KEY NOT NULL,
	`until` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `publication_rules` ADD `platforms` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `release_assets` ADD `withdrawn` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `releases` ADD `awaiting_assets` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sync_jobs` ADD `lease_until` integer;--> statement-breakpoint
UPDATE sync_jobs SET status='error', error='duplicate active job', finished_at=unixepoch()
WHERE status IN ('pending','running') AND id NOT IN (
 SELECT min(id) FROM sync_jobs WHERE status IN ('pending','running') GROUP BY project_id
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sync_one_active` ON `sync_jobs` (`project_id`) WHERE status IN ('pending','running');
--> statement-breakpoint
CREATE VIRTUAL TABLE IF NOT EXISTS releases_fts USING fts5(
  project_id UNINDEXED,
  tag,
  name,
  body,
  content='releases',
  content_rowid='id',
  tokenize='trigram'
);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS releases_fts_ai AFTER INSERT ON releases BEGIN
  INSERT INTO releases_fts(rowid, project_id, tag, name, body)
  VALUES (new.id, new.project_id, coalesce(new.tag,''), coalesce(new.name,''), coalesce(new.body,''));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS releases_fts_ad AFTER DELETE ON releases BEGIN
  INSERT INTO releases_fts(releases_fts, rowid, project_id, tag, name, body)
  VALUES ('delete', old.id, old.project_id, coalesce(old.tag,''), coalesce(old.name,''), coalesce(old.body,''));
END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS releases_fts_au AFTER UPDATE ON releases BEGIN
  INSERT INTO releases_fts(releases_fts, rowid, project_id, tag, name, body)
  VALUES ('delete', old.id, old.project_id, coalesce(old.tag,''), coalesce(old.name,''), coalesce(old.body,''));
  INSERT INTO releases_fts(rowid, project_id, tag, name, body)
  VALUES (new.id, new.project_id, coalesce(new.tag,''), coalesce(new.name,''), coalesce(new.body,''));
END;
--> statement-breakpoint
INSERT INTO releases_fts(releases_fts) VALUES ('rebuild');
--> statement-breakpoint
INSERT INTO releases_fts(releases_fts,rank) VALUES ('integrity-check',1);
