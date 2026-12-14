CREATE TABLE `card_inventory` (
	`code_id` integer PRIMARY KEY NOT NULL,
	`seed` text NOT NULL,
	`prefix` text NOT NULL,
	`order_id` text,
	`idempotency_key` text,
	`issued_at` integer,
	FOREIGN KEY (`code_id`) REFERENCES `redeem_codes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `card_inventory_order_id_unique` ON `card_inventory` (`order_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `card_inventory_idempotency_key_unique` ON `card_inventory` (`idempotency_key`);--> statement-breakpoint
CREATE TABLE `download_feedback` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`target` text NOT NULL,
	`reason` text NOT NULL,
	`reports` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL,
	`resolved_at` integer,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_target_idx` ON `download_feedback` (`site_id`,`target`,`reason`);--> statement-breakpoint
CREATE INDEX `feedback_pending_idx` ON `download_feedback` (`resolved_at`,`updated_at`);--> statement-breakpoint
ALTER TABLE `sites` ADD `announcement` text;