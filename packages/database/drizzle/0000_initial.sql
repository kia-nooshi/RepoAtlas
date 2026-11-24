CREATE TABLE `analysis_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`repository_id` text NOT NULL,
	`revision` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`repository_id`) REFERENCES `repositories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `analysis_snapshots_repository_created_idx` ON `analysis_snapshots` (`repository_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `repositories` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`source_kind` text NOT NULL,
	`source_location` text NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT "repositories_source_kind_check" CHECK("repositories"."source_kind" in ('local', 'github'))
);
