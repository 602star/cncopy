CREATE TABLE `obs_alert_states` (
	`fingerprint` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'firing' NOT NULL,
	`severity` text DEFAULT 'warning' NOT NULL,
	`summary` text NOT NULL,
	`messages_json` text DEFAULT '[]' NOT NULL,
	`first_fired_at` integer NOT NULL,
	`last_fired_at` integer NOT NULL,
	`last_notified_at` integer,
	`resolved_at` integer,
	`dedupe_count` integer DEFAULT 1 NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `obs_job_heartbeats` (
	`job_key` text PRIMARY KEY NOT NULL,
	`last_status` text DEFAULT 'unknown' NOT NULL,
	`last_started_at` integer,
	`last_finished_at` integer,
	`last_success_at` integer,
	`last_failure_at` integer,
	`failure_streak` integer DEFAULT 0 NOT NULL,
	`expected_interval_sec` integer DEFAULT 300 NOT NULL,
	`max_runtime_sec` integer DEFAULT 120 NOT NULL,
	`last_duration_ms` integer,
	`last_error` text,
	`updated_at` integer NOT NULL
);
