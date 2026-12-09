CREATE TABLE `site_content_revisions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`content_json` text NOT NULL,
	`source` text NOT NULL,
	`created_at` integer NOT NULL,
	`published_at` integer,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `site_content_revisions_site_id_idx` ON `site_content_revisions` (`site_id`,`id`);--> statement-breakpoint
ALTER TABLE `site_contents` ADD `draft_revision_id` integer;--> statement-breakpoint
ALTER TABLE `site_contents` ADD `published_revision_id` integer;--> statement-breakpoint
ALTER TABLE `site_contents` ADD `version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `site_contents` ADD `file_sync_pending` integer DEFAULT false NOT NULL;