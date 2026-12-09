CREATE TABLE `download_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`ticket_id` integer NOT NULL,
	`state` text NOT NULL,
	`is_range` integer DEFAULT false NOT NULL,
	`bytes_sent` integer DEFAULT 0 NOT NULL,
	`outcome` text,
	`started_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `download_tickets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `download_attempts_ticket_started_idx` ON `download_attempts` (`ticket_id`,`started_at`);--> statement-breakpoint
CREATE INDEX `download_attempts_updated_idx` ON `download_attempts` (`updated_at`);--> statement-breakpoint
CREATE TABLE `ticket_issue_replays` (
	`key_hash` text PRIMARY KEY NOT NULL,
	`binding_hash` text NOT NULL,
	`response_ciphertext` text NOT NULL,
	`expires_at` integer NOT NULL
);
