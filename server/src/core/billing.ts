import { and, eq } from "drizzle-orm";
import { getClanAccess } from "./clan-status.js";
import { getConfig } from "./config.js";
import type { DbClient } from "./db.js";
import { badRequest, forbidden, HttpError } from "./errors.js";
import { applyPlanChangePricing, resolveClanPrice, type BillingPlan } from "./pricing.js";
import { billingIdentities, clans, users } from "../schema.js";

const STRIPE_API = "https://api.stripe.com/v1";

export type FetchLike = typeof fetch;

function normalizePlan(value: unknown): BillingPlan {
  if (value !== "monthly" && value !== "yearly") {
    throw badRequest("Plan must be monthly or yearly");
  }
  return value;
}

export async function assertBillingAdmin(
  db: DbClient,
  clanId: number,
  userId: number
): Promise<void> {
  const admin = await db
    .select({ isAdmin: users.isAdmin })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.clanId, clanId)))
    .get();
  if (!admin?.isAdmin) throw forbidden("Only clan admins can manage billing");
}

export async function stripeApi(
  path: string,
  form: URLSearchParams | undefined,
  fetchImpl: FetchLike,
  method: "GET" | "POST" = "POST"
): Promise<Record<string, unknown>> {
  const key = getConfig().stripe.secretKey;
  if (!key) throw new HttpError(400, "Stripe is not configured");
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  if (form) headers["Content-Type"] = "application/x-www-form-urlencoded";
  const response = await fetchImpl(`${STRIPE_API}${path}`, {
    method,
    headers,
    body: form,
  });
  if (!response.ok) throw new HttpError(502, "Stripe rejected the billing request");
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    throw new HttpError(502, "Stripe returned an invalid response");
  }
}

async function stripeRequest(
  path: string,
  form: URLSearchParams,
  fetchImpl: FetchLike
): Promise<Record<string, unknown>> {
  return stripeApi(path, form, fetchImpl, "POST");
}

export interface CheckoutInput {
  plan?: unknown;
  successUrl: string;
  cancelUrl: string;
  fetchImpl?: FetchLike;
}

export async function createCheckoutSession(
  db: DbClient,
  clanId: number,
  input: CheckoutInput
): Promise<{ id: string; url: string; plan: BillingPlan }> {
  const plan = normalizePlan(input.plan);
  const config = getConfig().stripe;
  const priceId = plan === "yearly" ? config.priceYearly : config.priceMonthly;
  if (!priceId) throw new HttpError(400, `Stripe has no ${plan} price configured`);

  const form = new URLSearchParams({
    mode: "subscription",
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: `clan:${clanId}`,
    "metadata[clan_id]": String(clanId),
    "subscription_data[metadata][clan_id]": String(clanId),
  });
  const session = await stripeRequest(
    "/checkout/sessions",
    form,
    input.fetchImpl ?? globalThis.fetch
  );
  if (typeof session.id !== "string" || typeof session.url !== "string") {
    throw new HttpError(502, "Stripe returned an invalid checkout session");
  }
  await applyPlanChangePricing(db, clanId, plan);
  return { id: session.id, url: session.url, plan };
}

export interface PortalInput {
  returnUrl: string;
  fetchImpl?: FetchLike;
}

export async function createBillingPortalSession(
  db: DbClient,
  clanId: number,
  input: PortalInput
): Promise<{ id: string; url: string }> {
  const identity = await db
    .select({ customerId: billingIdentities.stripeCustomerId })
    .from(billingIdentities)
    .where(eq(billingIdentities.clanId, clanId))
    .get();
  if (!identity?.customerId) throw badRequest("No Stripe customer is linked to this clan");

  const form = new URLSearchParams({
    customer: identity.customerId,
    return_url: input.returnUrl,
  });
  const session = await stripeRequest(
    "/billing_portal/sessions",
    form,
    input.fetchImpl ?? globalThis.fetch
  );
  if (typeof session.id !== "string" || typeof session.url !== "string") {
    throw new HttpError(502, "Stripe returned an invalid billing portal session");
  }
  return { id: session.id, url: session.url };
}

export async function getCheckoutAmount(db: DbClient, clanId: number, plan: BillingPlan) {
  const price = await resolveClanPrice(db, clanId, plan);
  return { currency: price.currency, amount: price.amount };
}

function text(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function invoicesFromProvider(result: Record<string, unknown>) {
  const rows = Array.isArray(result.data) ? result.data : [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const invoice = row as Record<string, unknown>;
    const id = text(invoice.id);
    if (!id) return [];
    const created = typeof invoice.created === "number" ? invoice.created : null;
    const amount =
      typeof invoice.total === "number"
        ? invoice.total
        : typeof invoice.amount_due === "number"
          ? invoice.amount_due
          : 0;
    return [
      {
        id,
        number: text(invoice.number),
        status: text(invoice.status),
        amount,
        currency: text(invoice.currency),
        hosted_invoice_url: text(invoice.hosted_invoice_url),
        created: created === null ? null : new Date(created * 1000).toISOString(),
      },
    ];
  });
}

export interface BillingSummaryInput {
  fetchImpl?: FetchLike;
}

export async function getBillingSummary(
  db: DbClient,
  clanId: number,
  input: BillingSummaryInput = {}
) {
  const access = await getClanAccess(db, clanId);
  const [clan, identity] = await Promise.all([
    db.select().from(clans).where(eq(clans.id, clanId)).get(),
    db.select().from(billingIdentities).where(eq(billingIdentities.clanId, clanId)).get(),
  ]);
  const customerId = identity?.stripeCustomerId ?? null;
  let invoices: ReturnType<typeof invoicesFromProvider> = [];
  if (customerId) {
    const query = new URLSearchParams({ customer: customerId, limit: "10" });
    const result = await stripeApi(
      `/invoices?${query.toString()}`,
      undefined,
      input.fetchImpl ?? globalThis.fetch,
      "GET"
    );
    invoices = invoicesFromProvider(result);
  }

  return {
    plan: identity?.billingPlan ?? null,
    status: access.billingStatus,
    status_reason: access.statusReason,
    operational_status: access.operationalStatus,
    read_only: access.readOnly,
    read_only_reason: access.readOnlyReason,
    billing_email: access.billingEmail,
    verified: access.verified,
    trial_ends_at: access.trialEndsAt,
    trial_expired: access.trialExpired,
    current_period_end: identity?.currentPeriodEnd ?? null,
    price_overridden: !!clan?.priceOverridden,
    prices: {
      monthly: { name: "Monthly", amount: clan?.priceMonthly ?? 0, currency: clan?.currency ?? "usd" },
      yearly: { name: "Yearly", amount: clan?.priceYearly ?? 0, currency: clan?.currency ?? "usd" },
    },
    invoices,
  };
}
