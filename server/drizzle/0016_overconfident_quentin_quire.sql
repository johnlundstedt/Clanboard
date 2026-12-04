CREATE TABLE `moderation_terms` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`scope` text NOT NULL,
	`clan_id` integer DEFAULT 0 NOT NULL,
	`kind` text NOT NULL,
	`term` text NOT NULL,
	`normalized_term` text NOT NULL,
	`category` text,
	`created_by_type` text NOT NULL,
	`created_by_id` integer NOT NULL,
	`updated_by_type` text NOT NULL,
	`updated_by_id` integer NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_moderation_terms_scope_clan_kind_term` ON `moderation_terms` (`scope`,`clan_id`,`kind`,`normalized_term`);--> statement-breakpoint
CREATE INDEX `idx_moderation_terms_scope_clan` ON `moderation_terms` (`scope`,`clan_id`);--> statement-breakpoint
ALTER TABLE `calendar_cache` ADD `summary_flagged` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `calendar_cache` ADD `location_flagged` integer DEFAULT false NOT NULL;