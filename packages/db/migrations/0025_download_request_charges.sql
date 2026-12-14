CREATE TABLE `download_request_charges` (
	`request_hash` text PRIMARY KEY NOT NULL,
	`ticket_id` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`ticket_id`) REFERENCES `download_tickets`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `download_request_charges_expiry_idx` ON `download_request_charges` (`expires_at`);--> statement-breakpoint
CREATE INDEX `download_request_charges_ticket_idx` ON `download_request_charges` (`ticket_id`);