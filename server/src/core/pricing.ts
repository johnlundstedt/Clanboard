import { eq } from "drizzle-orm";
import { getConfig } from "./config.js";
import type { DbClient } from "./db.js";
import { badRequest, notFound } from "./errors.js";
import { clans, pricingConfig } from "../schema.js";

export type BillingPlan = "monthly" | "yearly";

export interface Pricing {
  currency: string;
  monthly: number;
  yearly: number;
}

export interface ClanPricing extends Pricing {
  overridden: boolean;
}

const DEFAULT_PRICING: Pricing = { currency: "usd", monthly: 1200, yearly: 12000 };

function normalizeCurrency(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string" || !/^[a-z]{3}$/.test(value.trim().toLowerCase())) {
    throw badRequest("Currency must be a three-letter code");
  }
  return value.trim().toLowerCase();
}

function normalizeAmount(value: unknown, fallback: number, name: string): number {
  if (value === undefined || value === null) return fallback;
  const amount = typeof value === "string" ? Number(value) : value;
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount <= 0) {
    throw badRequest(`${name} must be a positive whole number`);
  }
  return amount;
}

function toPricing(row: typeof pricingConfig.$inferSelect | undefined): Pricing {
  if (!row) return { ...DEFAULT_PRICING };
  return { currency: row.currency, monthly: row.monthlyPrice, yearly: row.yearlyPrice };
}

export async function getPricingConfig(db: DbClient): Promise<Pricing> {
  const row = await db.select().from(pricingConfig).where(eq(pricingConfig.id, 1)).get();
  return toPricing(row);
}

export interface UpdatePricingInput {
  currency?: unknown;
  monthly?: unknown;
  yearly?: unknown;
  price_monthly?: unknown;
  price_yearly?: unknown;
}

export async function setDefaultPricing(
  db: DbClient,
  input: UpdatePricingInput
): Promise<Pricing> {
  const current = await getPricingConfig(db);
  const values = {
    currency: normalizeCurrency(input.currency, current.currency),
    monthlyPrice: normalizeAmount(
      input.monthly ?? input.price_monthly,
      current.monthly,
      "Monthly price"
    ),
    yearlyPrice: normalizeAmount(
      input.yearly ?? input.price_yearly,
      current.yearly,
      "Yearly price"
    ),
    updatedAt: new Date().toISOString(),
  };
  await db
    .insert(pricingConfig)
    .values({ id: 1, ...values, trialDays: getConfig().trialDays })
    .onConflictDoUpdate({ target: pricingConfig.id, set: values })
    .run();
  return {
    currency: values.currency,
    monthly: values.monthlyPrice,
    yearly: values.yearlyPrice,
  };
}

export async function getClanPricing(db: DbClient, clanId: number): Promise<ClanPricing> {
  const clan = await db.select().from(clans).where(eq(clans.id, clanId)).get();
  if (!clan) throw notFound("Clan not found");
  return {
    currency: clan.currency,
    monthly: clan.priceMonthly,
    yearly: clan.priceYearly,
    overridden: clan.priceOverridden,
  };
}

export async function setClanPricingOverride(
  db: DbClient,
  clanId: number,
  input: UpdatePricingInput
): Promise<ClanPricing> {
  const current = await getClanPricing(db, clanId);
  const values = {
    currency: normalizeCurrency(input.currency, current.currency),
    priceMonthly: normalizeAmount(
      input.monthly ?? input.price_monthly,
      current.monthly,
      "Monthly price"
    ),
    priceYearly: normalizeAmount(
      input.yearly ?? input.price_yearly,
      current.yearly,
      "Yearly price"
    ),
    priceOverridden: true,
    updatedAt: new Date().toISOString(),
  };
  await db.update(clans).set(values).where(eq(clans.id, clanId)).run();
  return {
    currency: values.currency,
    monthly: values.priceMonthly,
    yearly: values.priceYearly,
    overridden: true,
  };
}

export async function clearClanPricingOverride(
  db: DbClient,
  clanId: number
): Promise<ClanPricing> {
  const current = await getClanPricing(db, clanId);
  await db
    .update(clans)
    .set({ priceOverridden: false, updatedAt: new Date().toISOString() })
    .where(eq(clans.id, clanId))
    .run();
  return { ...current, overridden: false };
}

export function planAmount(pricing: Pricing, plan: BillingPlan): number {
  return plan === "yearly" ? pricing.yearly : pricing.monthly;
}

export async function resolveClanPrice(
  db: DbClient,
  clanId: number,
  plan: BillingPlan
): Promise<{ currency: string; amount: number; overridden: boolean }> {
  const clan = await getClanPricing(db, clanId);
  return {
    currency: clan.currency,
    amount: planAmount(clan, plan),
    overridden: clan.overridden,
  };
}

export async function applyPlanChangePricing(
  db: DbClient,
  clanId: number,
  plan: BillingPlan
): Promise<{ currency: string; amount: number; overridden: boolean }> {
  const clan = await getClanPricing(db, clanId);
  if (clan.overridden) return resolveClanPrice(db, clanId, plan);
  const defaults = await getPricingConfig(db);
  await db
    .update(clans)
    .set({
      currency: defaults.currency,
      priceMonthly: defaults.monthly,
      priceYearly: defaults.yearly,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(clans.id, clanId))
    .run();
  return { currency: defaults.currency, amount: planAmount(defaults, plan), overridden: false };
}
