CREATE TABLE `analysis_diagnostics` (
	`analysis_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`code` text NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`analysis_id`, `ordinal`),
	FOREIGN KEY (`analysis_id`) REFERENCES `analysis_snapshots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `analysis_edges` (
	`analysis_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`source_id` text NOT NULL,
	`target_id` text NOT NULL,
	`kind` text NOT NULL,
	`category` text NOT NULL,
	`status` text NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`analysis_id`, `ordinal`),
	FOREIGN KEY (`analysis_id`) REFERENCES `analysis_snapshots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `analysis_edges_source_idx` ON `analysis_edges` (`analysis_id`,`source_id`);--> statement-breakpoint
CREATE TABLE `analysis_entities` (
	`analysis_id` text NOT NULL,
	`entity_id` text NOT NULL,
	`kind` text NOT NULL,
	`file_id` text,
	`data` text NOT NULL,
	PRIMARY KEY(`analysis_id`, `entity_id`),
	FOREIGN KEY (`analysis_id`) REFERENCES `analysis_snapshots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `analysis_files` (
	`analysis_id` text NOT NULL,
	`file_id` text NOT NULL,
	`path` text NOT NULL,
	`language` text NOT NULL,
	`metadata_type` text,
	`component` text,
	PRIMARY KEY(`analysis_id`, `file_id`),
	FOREIGN KEY (`analysis_id`) REFERENCES `analysis_snapshots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `analysis_job_events` (
	`sequence` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`job_id` text NOT NULL,
	`job` text NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `analysis_jobs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `analysis_job_events_job_seq_idx` ON `analysis_job_events` (`job_id`,`sequence`);--> statement-breakpoint
CREATE TABLE `analysis_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`repository_id` text NOT NULL,
	`source` text NOT NULL,
	`revision` text NOT NULL,
	`analyzer_version` text NOT NULL,
	`state` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`claim_token` text,
	`lease_until` integer,
	`snapshot_id` text,
	`error` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`repository_id`) REFERENCES `repositories`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`snapshot_id`) REFERENCES `analysis_snapshots`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "analysis_jobs_state_check" CHECK("analysis_jobs"."state" in ('queued', 'fetching', 'parsing', 'resolving', 'analyzing', 'completed', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE INDEX `analysis_jobs_state_lease_idx` ON `analysis_jobs` (`state`,`lease_until`);--> statement-breakpoint
CREATE UNIQUE INDEX `analysis_jobs_active_key_idx` ON `analysis_jobs` (`repository_id`,`revision`,`analyzer_version`) WHERE "analysis_jobs"."state" in ('queued', 'fetching', 'parsing', 'resolving', 'analyzing');--> statement-breakpoint
ALTER TABLE `analysis_snapshots` ADD `branch` text;--> statement-breakpoint
ALTER TABLE `analysis_snapshots` ADD `analyzer_version` text;--> statement-breakpoint
ALTER TABLE `analysis_snapshots` ADD `metrics` text;--> statement-breakpoint
ALTER TABLE `analysis_snapshots` ADD `cycles` text;--> statement-breakpoint
CREATE UNIQUE INDEX `analysis_snapshots_commit_version_idx` ON `analysis_snapshots` (`repository_id`,`revision`,`analyzer_version`);--> statement-breakpoint
ALTER TABLE `repositories` ADD `default_branch` text;