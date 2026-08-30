PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_release_assets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`release_id` integer NOT NULL,
	`project_id` integer NOT NULL,
	`github_asset_id` integer,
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
INSERT INTO `__new_release_assets`("id", "release_id", "project_id", "github_asset_id", "name", "size", "content_type", "digest", "browser_download_url", "created_at", "updated_at") SELECT "id", "release_id", "project_id", "github_asset_id", "name", "size", "content_type", "digest", "browser_download_url", "created_at", "updated_at" FROM `release_assets`;--> statement-breakpoint
DROP TABLE `release_assets`;--> statement-breakpoint
ALTER TABLE `__new_release_assets` RENAME TO `release_assets`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `release_assets_project_asset_idx` ON `release_assets` (`project_id`,`github_asset_id`);--> statement-breakpoint
CREATE INDEX `release_assets_release_id_idx` ON `release_assets` (`release_id`);--> statement-breakpoint
CREATE TABLE `__new_releases` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL,
	`github_release_id` integer,
	`tag` text NOT NULL,
	`name` text,
	`body` text,
	`published_at` integer,
	`prerelease` integer DEFAULT false NOT NULL,
	`draft` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'ACTIVE' NOT NULL,
	`source` text DEFAULT 'GITHUB' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_releases`("id", "project_id", "github_release_id", "tag", "name", "body", "published_at", "prerelease", "draft", "status", "source", "created_at", "updated_at") SELECT "id", "project_id", "github_release_id", "tag", "name", "body", "published_at", "prerelease", "draft", "status", 'GITHUB', "created_at", "updated_at" FROM `releases`;--> statement-breakpoint
DROP TABLE `releases`;--> statement-breakpoint
ALTER TABLE `__new_releases` RENAME TO `releases`;--> statement-breakpoint
CREATE UNIQUE INDEX `releases_project_release_idx` ON `releases` (`project_id`,`github_release_id`);--> statement-breakpoint
CREATE INDEX `releases_project_published_idx` ON `releases` (`project_id`,`published_at`);