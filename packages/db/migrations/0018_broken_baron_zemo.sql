CREATE INDEX `download_tickets_status_expires_idx` ON `download_tickets` (`status`,`expires_at`);--> statement-breakpoint
CREATE INDEX `download_events_created_idx` ON `download_events` (`created_at`);--> statement-breakpoint
CREATE INDEX `download_sessions_created_idx` ON `download_sessions` (`created_at`);--> statement-breakpoint
CREATE INDEX `download_sessions_ticket_idx` ON `download_sessions` (`ticket_id`);--> statement-breakpoint
CREATE INDEX `download_sessions_code_idx` ON `download_sessions` (`code_id`);--> statement-breakpoint
CREATE INDEX `gateway_metrics_reported_idx` ON `gateway_metrics` (`reported_at`);