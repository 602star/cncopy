CREATE TABLE `member_challenges` (
	`site_id` integer NOT NULL,
	`email` text NOT NULL,
	`digest` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `member_challenge_identity` ON `member_challenges` (`site_id`,`email`);--> statement-breakpoint
CREATE INDEX `member_challenge_expiry` ON `member_challenges` (`expires_at`);--> statement-breakpoint
CREATE TABLE `member_sessions` (
	`digest` text PRIMARY KEY NOT NULL,
	`member_id` integer NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `member_sessions_expiry` ON `member_sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `members` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`email` text NOT NULL,
	`created_at` integer NOT NULL,
	`subscribed_at` integer,
	`unsubscribe_key` text,
	`notified_at` integer,
	`notified_release` integer,
	`pending_release` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`retry_at` integer,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_unsubscribe_key_unique` ON `members` (`unsubscribe_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `members_site_email` ON `members` (`site_id`,`email`);--> statement-breakpoint
CREATE INDEX `members_subscription` ON `members` (`site_id`,`subscribed_at`,`notified_at`);--> statement-breakpoint
ALTER TABLE `redeem_codes` ADD `member_id` integer REFERENCES members(id);--> statement-breakpoint
CREATE INDEX `redeem_codes_member_idx` ON `redeem_codes` (`member_id`);