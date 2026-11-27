CREATE TABLE `clans` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `clans_slug_unique` ON `clans` (`slug`);--> statement-breakpoint
INSERT OR IGNORE INTO `clans` (`id`, `slug`, `name`, `created_at`, `updated_at`) VALUES (1, 'default', 'My Clan', datetime('now'), datetime('now'));--> statement-breakpoint
CREATE TABLE `pricing_config` (
	`id` integer PRIMARY KEY NOT NULL,
	`currency` text DEFAULT 'usd' NOT NULL,
	`monthly_price` integer DEFAULT 1200 NOT NULL,
	`yearly_price` integer DEFAULT 12000 NOT NULL,
	`trial_days` integer DEFAULT 30 NOT NULL,
	`member_quota` integer DEFAULT 10 NOT NULL,
	`calendar_quota` integer DEFAULT 5 NOT NULL,
	`upload_byte_quota` integer DEFAULT 104857600 NOT NULL,
	`updated_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
INSERT OR IGNORE INTO `pricing_config` (`id`) VALUES (1);--> statement-breakpoint
CREATE TABLE `billing_identities` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`clan_id` integer NOT NULL,
	`verified_at` text,
	`verification_token_hash` text,
	`verification_expires_at` text,
	`trial_started_at` text,
	`trial_ends_at` text,
	`stripe_customer_id` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`clan_id`) REFERENCES `clans`(`id`) ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `billing_identities_email_unique` ON `billing_identities` (`email`);--> statement-breakpoint
CREATE TABLE `instance_operators` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text NOT NULL,
	`password_hash` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `instance_operators_username_unique` ON `instance_operators` (`username`);--> statement-breakpoint
CREATE TABLE `audit_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`clan_id` integer,
	`actor_type` text NOT NULL,
	`actor_id` integer,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` integer,
	`reason` text,
	`old_values` text,
	`new_values` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`clan_id`) REFERENCES `clans`(`id`) ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `idx_audit_entries_clan` ON `audit_entries` (`clan_id`);--> statement-breakpoint
CREATE TABLE `kiosk_devices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`clan_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`label` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`token_hash` text,
	`expires_at` text,
	`paired_at` text,
	`revoked_at` text,
	`last_seen_at` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`clan_id`) REFERENCES `clans`(`id`) ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_kiosk_devices_clan` ON `kiosk_devices` (`clan_id`);--> statement-breakpoint
ALTER TABLE `calendar_cache` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
DROP INDEX IF EXISTS `idx_calendar_cache_conn_event`;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_calendar_cache_clan_conn_event` ON `calendar_cache` (`clan_id`,`connection_id`,`event_id`);--> statement-breakpoint
ALTER TABLE `meal_plan` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
DROP INDEX IF EXISTS `idx_meal_plan_date_slot`;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_meal_plan_clan_date_slot` ON `meal_plan` (`clan_id`,`date`,`meal_slot`);--> statement-breakpoint
ALTER TABLE `member_roles` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
DROP INDEX IF EXISTS `member_roles_name_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_member_roles_clan_name` ON `member_roles` (`clan_id`,`name`);--> statement-breakpoint
ALTER TABLE `task_categories` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
DROP INDEX IF EXISTS `task_categories_name_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_task_categories_clan_name` ON `task_categories` (`clan_id`,`name`);--> statement-breakpoint
ALTER TABLE `task_occurrences` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
DROP INDEX IF EXISTS `idx_task_occurrences_task_date`;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_task_occurrences_clan_task_date` ON `task_occurrences` (`clan_id`,`task_id`,`occurrence_date`);--> statement-breakpoint
ALTER TABLE `calendar_connections` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
CREATE INDEX `idx_calendar_connections_clan` ON `calendar_connections` (`clan_id`);--> statement-breakpoint
ALTER TABLE `holidays` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
CREATE INDEX `idx_holidays_clan` ON `holidays` (`clan_id`);--> statement-breakpoint
ALTER TABLE `list_items` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
CREATE INDEX `idx_list_items_clan` ON `list_items` (`clan_id`);--> statement-breakpoint
ALTER TABLE `lists` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
CREATE INDEX `idx_lists_clan` ON `lists` (`clan_id`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
CREATE INDEX `idx_tasks_clan` ON `tasks` (`clan_id`);--> statement-breakpoint
ALTER TABLE `users` ADD `clan_id` integer DEFAULT 1 NOT NULL REFERENCES clans(id);--> statement-breakpoint
CREATE INDEX `idx_users_clan` ON `users` (`clan_id`);
