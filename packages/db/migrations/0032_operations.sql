CREATE TABLE `mail_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`member_id` integer,
	`release_id` integer,
	`status` text NOT NULL,
	`reason` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `mail_events_member` ON `mail_events` (`member_id`,`id`);--> statement-breakpoint
CREATE INDEX `mail_events_created` ON `mail_events` (`created_at`);--> statement-breakpoint
CREATE INDEX `mail_events_site` ON `mail_events` (`site_id`,`id`);--> statement-breakpoint
CREATE TABLE `search_visits` (
	`id` text PRIMARY KEY NOT NULL,
	`site_id` integer NOT NULL,
	`term` text NOT NULL,
	`empty` integer NOT NULL,
	`converted` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `search_visits_created` ON `search_visits` (`created_at`);--> statement-breakpoint
CREATE INDEX `search_visits_site` ON `search_visits` (`site_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `download_tickets` ADD `member_id` integer REFERENCES members(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `ticket_member_history` ON `download_tickets` (`member_id`,`site_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `members` ADD `bounced_at` integer;