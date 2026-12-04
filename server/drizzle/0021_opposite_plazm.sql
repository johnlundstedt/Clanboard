ALTER TABLE `clans` ADD `onboarding_completed_at` text;--> statement-breakpoint
ALTER TABLE `billing_identities` DROP COLUMN `verification_token_hash`;--> statement-breakpoint
ALTER TABLE `billing_identities` DROP COLUMN `verification_expires_at`;