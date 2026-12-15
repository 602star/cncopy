CREATE TABLE `daily_reports` (
	`day` text PRIMARY KEY NOT NULL,
	`payload` text NOT NULL,
	`state` text NOT NULL,
	`attempts` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `publication_rules` (
	`project_id` integer PRIMARY KEY NOT NULL,
	`mode` text NOT NULL,
	`hours` integer DEFAULT 24 NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `site_rules` (
	`site_id` integer PRIMARY KEY NOT NULL,
	`ads` integer DEFAULT true NOT NULL,
	`direct` integer DEFAULT true NOT NULL,
	`github` integer DEFAULT true NOT NULL,
	`pan` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `releases` ADD `scheduled_at` integer;--> statement-breakpoint
ALTER TABLE `releases` ADD `visible_since` integer;--> statement-breakpoint
ALTER TABLE `releases` ADD `issue_note` text;--> statement-breakpoint
ALTER TABLE `releases` ADD `upstream_missing` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `releases_scheduled_idx` ON `releases` (`scheduled_at`);--> statement-breakpoint
ALTER TABLE `members` ADD `platforms` text DEFAULT '[]' NOT NULL;