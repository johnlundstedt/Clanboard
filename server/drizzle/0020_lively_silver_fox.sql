UPDATE `pricing_config` SET `monthly_price` = 500, `yearly_price` = 5000, `updated_at` = datetime('now') WHERE `id` = 1 AND (`monthly_price` <> 500 OR `yearly_price` <> 5000);--> statement-breakpoint
UPDATE `clans` SET `price_monthly` = 500, `price_yearly` = 5000, `updated_at` = datetime('now') WHERE `price_overridden` = 0 AND (`price_monthly` <> 500 OR `price_yearly` <> 5000);
