CREATE TABLE `billing_events` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`clan_id` integer,
	`processed_at` text NOT NULL,
	FOREIGN KEY (`clan_id`) REFERENCES `clans`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `billing_identities` ADD `stripe_subscription_id` text;--> statement-breakpoint
ALTER TABLE `billing_identities` ADD `billing_plan` text;--> statement-breakpoint
ALTER TABLE `billing_identities` ADD `current_period_end` text;