CREATE TABLE `service_metrics` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`service` text NOT NULL,
	`pid` integer,
	`cpu_percent` real,
	`memory_bytes` integer,
	`heap_used_bytes` integer,
	`heap_total_bytes` integer,
	`eventloop_lag_ms` real,
	`uptime_seconds` integer,
	`reported_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `service_metrics_service_unique` ON `service_metrics` (`service`);