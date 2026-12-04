ALTER TABLE `clans` ADD `operational_status` text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE `clans` ADD `billing_status` text DEFAULT 'trialing' NOT NULL;--> statement-breakpoint
ALTER TABLE `clans` ADD `status_reason` text;--> statement-breakpoint
ALTER TABLE `clans` ADD `operational_status_changed_at` text DEFAULT '1970-01-01 00:00:00' NOT NULL;--> statement-breakpoint
ALTER TABLE `clans` ADD `billing_status_changed_at` text DEFAULT '1970-01-01 00:00:00' NOT NULL;--> statement-breakpoint
UPDATE `clans` SET `operational_status` = 'active', `billing_status` = 'active' WHERE `id` = 1 AND `operational_status_changed_at` = '1970-01-01 00:00:00';--> statement-breakpoint
UPDATE `clans` SET `operational_status_changed_at` = datetime('now'), `billing_status_changed_at` = datetime('now') WHERE `operational_status_changed_at` = '1970-01-01 00:00:00' OR `billing_status_changed_at` = '1970-01-01 00:00:00';--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `clans_status_timestamps_insert` AFTER INSERT ON `clans` BEGIN UPDATE `clans` SET `operational_status_changed_at` = datetime('now') WHERE `id` = NEW.id AND `operational_status_changed_at` = '1970-01-01 00:00:00'; UPDATE `clans` SET `billing_status_changed_at` = datetime('now') WHERE `id` = NEW.id AND `billing_status_changed_at` = '1970-01-01 00:00:00'; END;