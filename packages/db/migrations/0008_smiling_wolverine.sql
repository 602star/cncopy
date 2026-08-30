PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_asset_distributions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`asset_id` integer,
	`project_id` integer,
	`type` text DEFAULT 'GITHUB' NOT NULL,
	`provider` text DEFAULT 'NONE' NOT NULL,
	`url` text,
	`access_code` text,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`operator_note` text,
	`verified_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `release_assets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_asset_distributions`("id", "asset_id", "project_id", "type", "provider", "url", "access_code", "status", "sort_order", "operator_note", "verified_at", "created_at", "updated_at") SELECT "id", "asset_id", NULL, "type", "provider", "url", "access_code", "status", "sort_order", "operator_note", "verified_at", "created_at", "updated_at" FROM `asset_distributions`;--> statement-breakpoint
DROP TABLE `asset_distributions`;--> statement-breakpoint
ALTER TABLE `__new_asset_distributions` RENAME TO `asset_distributions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `asset_distributions_asset_idx` ON `asset_distributions` (`asset_id`,`type`,`provider`);--> statement-breakpoint
CREATE INDEX `asset_distributions_project_idx` ON `asset_distributions` (`project_id`,`type`,`provider`);--> statement-breakpoint
CREATE TABLE `__new_download_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`asset_id` integer,
	`channel` text NOT NULL,
	`code_id` integer,
	`ticket_id` integer,
	`cache_status` text,
	`bytes_sent` integer DEFAULT 0 NOT NULL,
	`country` text,
	`referrer` text,
	`ip_hash` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_id`) REFERENCES `release_assets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_download_events`("id", "site_id", "asset_id", "channel", "code_id", "ticket_id", "cache_status", "bytes_sent", "country", "referrer", "ip_hash", "created_at") SELECT "id", "site_id", "asset_id", "channel", "code_id", "ticket_id", "cache_status", "bytes_sent", "country", "referrer", "ip_hash", "created_at" FROM `download_events`;--> statement-breakpoint
DROP TABLE `download_events`;--> statement-breakpoint
ALTER TABLE `__new_download_events` RENAME TO `download_events`;--> statement-breakpoint
CREATE INDEX `download_events_site_created_idx` ON `download_events` (`site_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `download_events_asset_created_idx` ON `download_events` (`asset_id`,`created_at`);--> statement-breakpoint
UPDATE `asset_distributions`
SET `project_id` = (
  SELECT `release_assets`.`project_id`
  FROM `release_assets`
  WHERE `release_assets`.`id` = `asset_distributions`.`asset_id`
)
WHERE `type` = 'PAN' AND `project_id` IS NULL AND `asset_id` IS NOT NULL;