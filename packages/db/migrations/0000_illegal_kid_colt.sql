CREATE TABLE `projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`name` text NOT NULL,
	`github_owner` text,
	`github_repo` text,
	`official_url` text,
	`license_name` text,
	`authorization_note` text,
	`github_visibility` text DEFAULT 'PUBLIC' NOT NULL,
	`source_auth_mode` text DEFAULT 'NONE' NOT NULL,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`last_sync_at` integer,
	`next_sync_at` integer,
	`sync_status` text,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`github_etag` text,
	`github_last_modified` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_key_unique` ON `projects` (`key`);--> statement-breakpoint
CREATE INDEX `projects_github_idx` ON `projects` (`github_owner`,`github_repo`);--> statement-breakpoint
CREATE TABLE `site_hosts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`hostname` text NOT NULL,
	`host_type` text DEFAULT 'PRIMARY' NOT NULL,
	`is_canonical` integer DEFAULT false NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `site_hosts_hostname_idx` ON `site_hosts` (`hostname`);--> statement-breakpoint
CREATE INDEX `site_hosts_site_id_idx` ON `site_hosts` (`site_id`);--> statement-breakpoint
CREATE TABLE `sites` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`domain` text NOT NULL,
	`slug` text,
	`www_domain` text,
	`download_domain` text,
	`name_zh` text,
	`brand_name` text,
	`locale` text DEFAULT 'zh-CN' NOT NULL,
	`logo_url` text,
	`theme_json` text NOT NULL,
	`seo_json` text NOT NULL,
	`analytics_json` text NOT NULL,
	`status` text DEFAULT 'DRAFT' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sites_domain_unique` ON `sites` (`domain`);--> statement-breakpoint
CREATE UNIQUE INDEX `sites_slug_unique` ON `sites` (`slug`);--> statement-breakpoint
CREATE INDEX `sites_project_id_idx` ON `sites` (`project_id`);--> statement-breakpoint
CREATE TABLE `asset_distributions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`asset_id` integer NOT NULL,
	`type` text DEFAULT 'GITHUB' NOT NULL,
	`provider` text DEFAULT 'NONE' NOT NULL,
	`url` text,
	`access_code` text,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`operator_note` text,
	`verified_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`asset_id`) REFERENCES `release_assets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `asset_distributions_asset_idx` ON `asset_distributions` (`asset_id`,`type`,`provider`);--> statement-breakpoint
CREATE TABLE `release_assets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`release_id` integer NOT NULL,
	`project_id` integer NOT NULL,
	`github_asset_id` integer NOT NULL,
	`name` text NOT NULL,
	`size` integer NOT NULL,
	`content_type` text,
	`digest` text,
	`browser_download_url` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `release_assets_project_asset_idx` ON `release_assets` (`project_id`,`github_asset_id`);--> statement-breakpoint
CREATE INDEX `release_assets_release_id_idx` ON `release_assets` (`release_id`);--> statement-breakpoint
CREATE TABLE `releases` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`github_release_id` integer NOT NULL,
	`tag` text NOT NULL,
	`name` text,
	`body` text,
	`published_at` integer,
	`prerelease` integer DEFAULT false NOT NULL,
	`draft` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `releases_project_release_idx` ON `releases` (`project_id`,`github_release_id`);--> statement-breakpoint
CREATE INDEX `releases_project_published_idx` ON `releases` (`project_id`,`published_at`);--> statement-breakpoint
CREATE TABLE `download_tickets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`token_hash` text NOT NULL,
	`code_id` integer NOT NULL,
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
CREATE UNIQUE INDEX `download_tickets_hash_idx` ON `download_tickets` (`token_hash`);--> statement-breakpoint
CREATE INDEX `download_tickets_expires_idx` ON `download_tickets` (`expires_at`);--> statement-breakpoint
CREATE INDEX `download_tickets_asset_idx` ON `download_tickets` (`asset_id`);--> statement-breakpoint
CREATE TABLE `redeem_batches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`quantity` integer NOT NULL,
	`sales_channel` text,
	`note` text,
	`created_by` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `redeem_codes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`code_hash` text NOT NULL,
	`code_prefix` text NOT NULL,
	`max_uses` integer,
	`used_count` integer DEFAULT 0 NOT NULL,
	`valid_from` integer NOT NULL,
	`expires_at` integer,
	`scope_type` text DEFAULT 'site' NOT NULL,
	`scope_id` integer,
	`enabled` integer DEFAULT true NOT NULL,
	`batch_id` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`batch_id`) REFERENCES `redeem_batches`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `redeem_codes_hash_idx` ON `redeem_codes` (`code_hash`);--> statement-breakpoint
CREATE INDEX `redeem_codes_site_enabled_idx` ON `redeem_codes` (`site_id`,`enabled`);--> statement-breakpoint
CREATE INDEX `redeem_codes_batch_idx` ON `redeem_codes` (`batch_id`);--> statement-breakpoint
CREATE TABLE `download_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`asset_id` integer NOT NULL,
	`channel` text NOT NULL,
	`code_id` integer,
	`ticket_id` integer,
	`cache_status` text,
	`bytes_sent` integer DEFAULT 0 NOT NULL,
	`country` text,
	`referrer` text,
	`ip_hash` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_id`) REFERENCES `release_assets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `download_events_site_created_idx` ON `download_events` (`site_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `download_events_asset_created_idx` ON `download_events` (`asset_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `download_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`site_id` integer NOT NULL,
	`asset_id` integer NOT NULL,
	`ticket_id` integer,
	`code_id` integer,
	`cache_mode` text,
	`started_at` integer NOT NULL,
	`completed_at` integer,
	`request_count` integer DEFAULT 0 NOT NULL,
	`range_count` integer DEFAULT 0 NOT NULL,
	`bytes_sent` integer DEFAULT 0 NOT NULL,
	`origin_bytes` integer DEFAULT 0 NOT NULL,
	`cache_hit_bytes` integer DEFAULT 0 NOT NULL,
	`outcome` text,
	`ip_hash` text,
	`country` text,
	`user_agent_class` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_id`) REFERENCES `release_assets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`ticket_id`) REFERENCES `download_tickets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`code_id`) REFERENCES `redeem_codes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `download_sessions_site_created_idx` ON `download_sessions` (`site_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `download_sessions_asset_created_idx` ON `download_sessions` (`asset_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `ad_campaigns` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text DEFAULT 'internal' NOT NULL,
	`target_url` text,
	`creative` text NOT NULL,
	`start_at` integer,
	`end_at` integer,
	`priority` integer DEFAULT 0 NOT NULL,
	`weight` integer DEFAULT 1 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ad_placements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`campaign_id` integer NOT NULL,
	`site_id` integer NOT NULL,
	`slot_key` text NOT NULL,
	`page_rule` text,
	`device_rule` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `ad_campaigns`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`site_id`) REFERENCES `sites`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ad_placements_site_slot_idx` ON `ad_placements` (`site_id`,`slot_key`);--> statement-breakpoint
CREATE TABLE `ad_slots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slot_key` text NOT NULL,
	`name` text NOT NULL,
	`allowed_formats` text,
	`reserved_height` integer,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ad_slots_slot_key_unique` ON `ad_slots` (`slot_key`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`actor` text NOT NULL,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` integer,
	`before` text,
	`after` text,
	`ip_hash` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_logs_entity_idx` ON `audit_logs` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `audit_logs_created_idx` ON `audit_logs` (`created_at`);