CREATE TABLE `free_quota_grants` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`asset_id` integer NOT NULL,
	`ticket_id` integer NOT NULL,
	`visitor_id_hash` text NOT NULL,
	`fp_hash` text,
	`ip_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_id`) REFERENCES `release_assets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ticket_id`) REFERENCES `download_tickets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `free_quota_grants_visitor_idx` ON `free_quota_grants` (`visitor_id_hash`,`created_at`);--> statement-breakpoint
CREATE INDEX `free_quota_grants_fp_idx` ON `free_quota_grants` (`fp_hash`,`created_at`);--> statement-breakpoint
CREATE INDEX `free_quota_grants_ip_idx` ON `free_quota_grants` (`ip_hash`,`created_at`);--> statement-breakpoint
CREATE INDEX `free_quota_grants_site_created_idx` ON `free_quota_grants` (`site_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `free_quota_grants_created_idx` ON `free_quota_grants` (`created_at`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_download_tickets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`token_hash` text NOT NULL,
	`code_id` integer,
	`site_id` integer NOT NULL,
	`asset_id` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`max_requests` integer DEFAULT 16 NOT NULL,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`code_id`) REFERENCES `redeem_codes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_id`) REFERENCES `release_assets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_download_tickets`("id", "token_hash", "code_id", "site_id", "asset_id", "expires_at", "consumed_at", "max_requests", "status", "created_at") SELECT "id", "token_hash", "code_id", "site_id", "asset_id", "expires_at", "consumed_at", "max_requests", "status", "created_at" FROM `download_tickets`;--> statement-breakpoint
DROP TABLE `download_tickets`;--> statement-breakpoint
ALTER TABLE `__new_download_tickets` RENAME TO `download_tickets`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `download_tickets_hash_idx` ON `download_tickets` (`token_hash`);--> statement-breakpoint
CREATE INDEX `download_tickets_expires_idx` ON `download_tickets` (`expires_at`);--> statement-breakpoint
CREATE INDEX `download_tickets_asset_idx` ON `download_tickets` (`asset_id`);