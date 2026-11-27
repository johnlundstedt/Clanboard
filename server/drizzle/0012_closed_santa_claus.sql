ALTER TABLE `clans` ADD `currency` text DEFAULT 'usd' NOT NULL;--> statement-breakpoint
ALTER TABLE `clans` ADD `price_monthly` integer DEFAULT 1200 NOT NULL;--> statement-breakpoint
ALTER TABLE `clans` ADD `price_yearly` integer DEFAULT 12000 NOT NULL;--> statement-breakpoint
ALTER TABLE `clans` ADD `price_overridden` integer DEFAULT false NOT NULL;