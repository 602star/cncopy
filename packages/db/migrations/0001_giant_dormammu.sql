CREATE TABLE `ad_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`campaign_id` integer NOT NULL,
	`placement_id` integer,
	`slot_key` text NOT NULL,
	`event_type` text NOT NULL,
	`ip_hash` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`campaign_id`) REFERENCES `ad_campaigns`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`placement_id`) REFERENCES `ad_placements`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ad_events_site_created_idx` ON `ad_events` (`site_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `ad_events_campaign_created_idx` ON `ad_events` (`campaign_id`,`created_at`);