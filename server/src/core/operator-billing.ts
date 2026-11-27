import { eq } from "drizzle-orm";
import { getBillingSummary, stripeApi, type FetchLike } from "./billing.js";
import { getConfig } from "./config.js";
import type { DbClient } from "./db.js";
import { badRequest, HttpError } from "./errors.js";
import { assertOperator } from "./operators.js";
import { getClanOwner } from "./ownership.js";
import { mapSubscriptionStatus } from "./webhook.js";
import { auditEntries, billingIdentities, clans } from "../schema.js";

interface BaseInput {
  operatorId: number;
  reason?: string;
  fetchImpl?: FetchLike;
  now?: string;
}

interface OperatorAudit {
  clanId: number;
  operatorId: number;
  action: string;
  reason?: string;
  oldValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  now: string;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function unixToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return new Date(value * 1000).toISOString();
}

async function currentState(db: DbClient, clanId: number) {
  const row = await db
    .select({
      billingStatus: clans.billingStatus,
      customerId: billingIdentities.stripeCustomerId,
      subscriptionId: billingIdentities.stripeSubscriptionId,
      billingPlan: billingIdentities.billingPlan,
      currentPeriodEnd: billingIdentities.currentPeriodEnd,
    })
    .from(clans)
    .innerJoin(billingIdentities, eq(billingIdentities.clanId, clans.id))
    .where(eq(clans.id, clanId))
    .get();
  if (!row) throw badRequest("Clan billing identity not found");
  return row;
}

async function writeAudit(db: DbClient, input: OperatorAudit): Promise<void> {
  await db
    .insert(auditEntries)
    .values({
      clanId: input.clanId,
      actorType: "operator",
      actorId: input.operatorId,
      action: input.action,
      targetType: "billing",
      targetId: input.clanId,
      reason: input.reason ?? null,
      oldValues: JSON.stringify(input.oldValues),
      newValues: JSON.stringify(input.newValues),
      createdAt: input.now,
    })
    .run();
}

export interface RefundInput extends BaseInput {
  paymentIntentId?: string;
  chargeId?: string;
}

export async function operatorRefund(
  db: DbClient,
  clanId: number,
  input: RefundInput
): Promise<{ id: string; status: string | null }> {
  await assertOperator(db, input.operatorId);
  const before = await currentState(db, clanId);
  const form = new URLSearchParams();
  if (input.paymentIntentId) form.set("payment_intent", input.paymentIntentId);
  else if (input.chargeId) form.set("charge", input.chargeId);
  else throw badRequest("A payment intent or charge is required");

  const result = await stripeApi("/refunds", form, input.fetchImpl ?? globalThis.fetch);
  const id = text(result.id);
  if (!id) throw new HttpError(502, "Stripe returned an invalid refund");
  const now = input.now ?? new Date().toISOString();

  await writeAudit(db, {
    clanId,
    operatorId: input.operatorId,
    action: "operator.refund",
    reason: input.reason,
    oldValues: { billing_status: before.billingStatus, customer_id: before.customerId },
    newValues: {
      refund_id: id,
      status: text(result.status),
      payment_intent_id: input.paymentIntentId ?? null,
      charge_id: input.chargeId ?? null,
    },
    now,
  });
  return { id, status: text(result.status) };
}

export interface OperatorCancelInput extends BaseInput {
  subscriptionId?: string;
}

export async function operatorCancelSubscription(
  db: DbClient,
  clanId: number,
  input: OperatorCancelInput
): Promise<{ id: string; status: string }> {
  await assertOperator(db, input.operatorId);
  const before = await currentState(db, clanId);
  const id = input.subscriptionId ?? before.subscriptionId;
  if (!id) throw badRequest("No Stripe subscription is linked to this clan");

  const result = await stripeApi(
    `/subscriptions/${encodeURIComponent(id)}`,
    new URLSearchParams(),
    input.fetchImpl ?? globalThis.fetch
  );
  const resultId = text(result.id) ?? id;
  const now = input.now ?? new Date().toISOString();

  await db
    .update(clans)
    .set({ billingStatus: "canceled", statusReason: null, billingStatusChangedAt: now, updatedAt: now })
    .where(eq(clans.id, clanId))
    .run();
  await writeAudit(db, {
    clanId,
    operatorId: input.operatorId,
    action: "operator.cancel_subscription",
    reason: input.reason,
    oldValues: {
      billing_status: before.billingStatus,
      subscription_id: before.subscriptionId,
    },
    newValues: {
      billing_status: "canceled",
      subscription_id: resultId,
      provider_status: text(result.status),
    },
    now,
  });
  return { id: resultId, status: text(result.status) ?? "canceled" };
}

export interface ReconcileInput extends BaseInput {
  subscriptionId?: string;
}

export async function operatorReconcileBilling(
  db: DbClient,
  clanId: number,
  input: ReconcileInput
): Promise<{ status: string; plan: string | null }> {
  await assertOperator(db, input.operatorId);
  const before = await currentState(db, clanId);
  const id = input.subscriptionId ?? before.subscriptionId;
  if (!id) throw badRequest("No Stripe subscription is linked to this clan");

  const result = await stripeApi(
    `/subscriptions/${encodeURIComponent(id)}`,
    undefined,
    input.fetchImpl ?? globalThis.fetch,
    "GET"
  );
  const status = mapSubscriptionStatus(result.status, false);
  const customer = text(result.customer) ?? text(object(result.customer).id) ?? before.customerId;
  const itemsValue = object(result.items).data;
  const items = Array.isArray(itemsValue) ? itemsValue : [];
  const priceId = text(object(object(items[0]).price).id);
  const stripe = getConfig().stripe;
  const plan =
    priceId === stripe.priceYearly && priceId
      ? "yearly"
      : priceId === stripe.priceMonthly && priceId
        ? "monthly"
        : before.billingPlan;
  const currentPeriodEnd = unixToIso(result.current_period_end) ?? before.currentPeriodEnd;
  const now = input.now ?? new Date().toISOString();

  await db
    .update(billingIdentities)
    .set({
      stripeCustomerId: customer,
      stripeSubscriptionId: id,
      billingPlan: plan,
      currentPeriodEnd,
    })
    .where(eq(billingIdentities.clanId, clanId))
    .run();
  await db
    .update(clans)
    .set({ billingStatus: status, statusReason: null, billingStatusChangedAt: now, updatedAt: now })
    .where(eq(clans.id, clanId))
    .run();
  await writeAudit(db, {
    clanId,
    operatorId: input.operatorId,
    action: "operator.reconcile_billing",
    reason: input.reason,
    oldValues: {
      billing_status: before.billingStatus,
      billing_plan: before.billingPlan,
      customer_id: before.customerId,
      subscription_id: before.subscriptionId,
    },
    newValues: {
      billing_status: status,
      billing_plan: plan,
      customer_id: customer,
      subscription_id: id,
      current_period_end: currentPeriodEnd,
    },
    now,
  });
  return { status, plan };
}

export type OperatorSummaryInput = BaseInput;

export async function getOperatorBillingSummary(
  db: DbClient,
  clanId: number,
  input: OperatorSummaryInput
) {
  await assertOperator(db, input.operatorId);
  const [summary, clan, identity, owner] = await Promise.all([
    getBillingSummary(db, clanId, { fetchImpl: input.fetchImpl }),
    db.select().from(clans).where(eq(clans.id, clanId)).get(),
    db.select().from(billingIdentities).where(eq(billingIdentities.clanId, clanId)).get(),
    getClanOwner(db, clanId),
  ]);
  return {
    ...summary,
    clan: { id: clanId, name: clan?.name ?? null, slug: clan?.slug ?? null },
    owner,
    support_note: clan?.statusReason ?? null,
    provider_ids: {
      customer_id: identity?.stripeCustomerId ?? null,
      subscription_id: identity?.stripeSubscriptionId ?? null,
    },
  };
}
