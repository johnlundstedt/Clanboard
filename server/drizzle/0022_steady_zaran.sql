CREATE TABLE `external_identities` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`provider` text NOT NULL,
	`provider_subject` text NOT NULL,
	`user_id` integer,
	`email` text,
	`email_verified_at` text,
	`last_used_at` text,
	`pending_expires_at` text,
	`created_at` text DEFAULT (datetime('now')) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_external_identities_provider_subject` ON `external_identities` (`provider`,`provider_subject`);--> statement-breakpoint
CREATE INDEX `idx_external_identities_user` ON `external_identities` (`user_id`);--> statement-breakpoint
CREATE INDEX `idx_external_identities_email` ON `external_identities` (`email`);