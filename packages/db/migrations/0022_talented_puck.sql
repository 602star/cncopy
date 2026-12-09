CREATE TABLE `conversion_visits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`visitor_hash` text NOT NULL,
	`guide_slug` text NOT NULL,
	`guide_title` text NOT NULL,
	`viewed_at` integer NOT NULL,
	`clicked_at` integer,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conversion_visits_session_guide_idx` ON `conversion_visits` (`site_id`,`visitor_hash`,`guide_slug`);--> statement-breakpoint
CREATE INDEX `conversion_visits_site_viewed_idx` ON `conversion_visits` (`site_id`,`viewed_at`);--> statement-breakpoint
CREATE INDEX `conversion_visits_viewed_idx` ON `conversion_visits` (`viewed_at`);--> statement-breakpoint
ALTER TABLE `download_tickets` ADD `conversion_visit_id` integer REFERENCES conversion_visits(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `download_tickets_conversion_idx` ON `download_tickets` (`conversion_visit_id`);--> statement-breakpoint
CREATE INDEX `download_tickets_site_created_idx` ON `download_tickets` (`site_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `download_events` ADD `conversion_visit_id` integer REFERENCES conversion_visits(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `download_events_conversion_idx` ON `download_events` (`conversion_visit_id`);