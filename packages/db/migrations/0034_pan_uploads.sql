CREATE TABLE `pan_uploads` (
	`distribution_id` integer PRIMARY KEY NOT NULL,
	`release_id` integer NOT NULL,
	`confirmed_at` integer NOT NULL,
	FOREIGN KEY (`distribution_id`) REFERENCES `asset_distributions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`release_id`) REFERENCES `releases`(`id`) ON UPDATE no action ON DELETE cascade
);
