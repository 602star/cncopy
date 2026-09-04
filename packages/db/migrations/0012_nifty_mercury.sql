CREATE TABLE `login_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`ip` text NOT NULL,
	`address` text,
	`method` text DEFAULT 'password' NOT NULL,
	`status` text NOT NULL,
	`user_agent` text,
	`message` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `login_logs_created_idx` ON `login_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `login_logs_ip_idx` ON `login_logs` (`ip`);--> statement-breakpoint
CREATE INDEX `login_logs_status_idx` ON `login_logs` (`status`);