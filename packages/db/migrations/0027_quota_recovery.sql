CREATE TABLE `quota_recoveries` (
	`id` integer PRIMARY KEY NOT NULL,
	`total` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE `download_attempts` ADD `charge_hash` text;--> statement-breakpoint
ALTER TABLE `download_attempts` ADD `refunded` integer DEFAULT false NOT NULL;