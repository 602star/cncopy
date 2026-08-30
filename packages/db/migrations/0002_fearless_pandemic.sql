CREATE TABLE `gateway_metrics` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`node_id` text NOT NULL,
	`bytes_sent` integer DEFAULT 0 NOT NULL,
	`bytes_origin` integer DEFAULT 0 NOT NULL,
	`active_connections` integer DEFAULT 0 NOT NULL,
	`cache_hit_ratio` real DEFAULT 0 NOT NULL,
	`bandwidth_usage` real,
	`disk_usage` real,
	`healthy` integer DEFAULT true NOT NULL,
	`reported_at` integer NOT NULL,
	FOREIGN KEY (`node_id`) REFERENCES `gateway_nodes`(`node_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `gateway_metrics_node_reported_idx` ON `gateway_metrics` (`node_id`,`reported_at`);--> statement-breakpoint
CREATE TABLE `gateway_nodes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`node_id` text NOT NULL,
	`name` text NOT NULL,
	`endpoint` text NOT NULL,
	`region` text DEFAULT 'default' NOT NULL,
	`max_bandwidth_mbps` real DEFAULT 1000 NOT NULL,
	`weight` integer DEFAULT 5 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`last_heartbeat_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gateway_nodes_node_id_unique` ON `gateway_nodes` (`node_id`);--> statement-breakpoint
CREATE INDEX `gateway_nodes_enabled_idx` ON `gateway_nodes` (`enabled`);