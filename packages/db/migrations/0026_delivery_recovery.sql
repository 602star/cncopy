ALTER TABLE `download_request_charges` ADD `pending` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `download_events` ADD `event_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `download_events_event_id_idx` ON `download_events` (`event_id`);--> statement-breakpoint
ALTER TABLE `download_sessions` ADD `event_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `download_sessions_event_id_idx` ON `download_sessions` (`event_id`);--> statement-breakpoint
ALTER TABLE `ad_events` ADD `event_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `ad_events_event_id_idx` ON `ad_events` (`event_id`);