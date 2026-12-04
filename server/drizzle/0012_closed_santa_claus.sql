ALTER TABLE `clans` ADD `currency` text DEFAULT 'usd' NOT NULL;--> statement-breakpoint
ALTER TABLE `clans` ADD `price_monthly` integer DEFAULT 500 NOT NULL;--> statement-breakpoint
ALTER TABLE `clans` ADD `price_yearly` integer DEFAULT 5000 NOT NULL;--> statement-breakpoint
ALTER TABLE `clans` ADD `price_overridden` integer DEFAULT false NOT NULL;