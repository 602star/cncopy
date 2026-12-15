ALTER TABLE `projects` ADD `group_name` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `tags` text DEFAULT '[]' NOT NULL;