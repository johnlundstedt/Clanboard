import { eq } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { billingEvents, billingIdentities, clans, auditEntries } from "../schema.js";

const TOLERANCE_SECONDS = 300;

type JsonRecord = Record<string, unknown>;

export interface StripeEvent {
  id?: string;
  type?: string;
  data?: { object?: JsonRecord };
}

function record(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : {};
}

function hexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function parseStripeSignature(header: string): { timestamp: number; signatures: string[] } | null {
  const parts = header.split(",").map((part) => part.trim());
  const timestampPart = parts.find((part) => part.startsWith("t="));
  const signatures = parts
    .filter((part) => part.startsWith("v1="))
    .map((part) => part.slice(3));
  if (!timestampPart || signatures.length === 0) return null;
  const timestamp = Number(timestampPart.slice(2));
  if (!Number.isSafeInteger(timestamp)) return null;
  return { timestamp, signatures };
}

export async function verifyStripeSignature(
  header: string,
  payload: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<boolean> {
  const parsed = parseStripeSignature(header);
  if (!parsed || Math.abs(nowSeconds - parsed.timestamp) > TOLERANCE_SECONDS) return false;
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${parsed.timestamp}.${payload}`)
  );
  const expected = Array.from(new Uint8Array(signature), (b) => b.toString(16).padStart(2, "0")).join("");
  return parsed.signatures.some((candidate) => hexEqual(candidate, expected));
}

function customerId(value: unknown): string | null {
  if (typeof value === "string") return value;
  const obj = record(value);
  return typeof obj.id === "string" ? obj.id : null;
}

function unixToIso(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return new Date(value * 1000).toISOString();
}

export function mapSubscriptionStatus(status: unknown, deleted: boolean): string {
  if (deleted) return "canceled";
  if (status === "active" || status === "trialing" || status === "past_due" || status === "canceled") {
    return status;
  }
  if (status === "unpaid" || status === "incomplete_expired") return "canceled";
  if (status === "incomplete") return "past_due";
  return "active";
}

async function findIdentity(db: DbClient, object: JsonRecord) {
  const customer = customerId(object.customer);
  const subscription = typeof object.subscription === "string" ? object.subscription : null;
  const subscriptionObjectId = typeof object.id === "string" ? object.id : null;
  if (subscriptionObjectId) {
    const bySubscription = await db
      .select()
      .from(billingIdentities)
      .where(eq(billingIdentities.stripeSubscriptionId, subscriptionObjectId))
      .get();
    if (bySubscription) return bySubscription;
  }
  if (subscription) {
    const bySubscription = await db
      .select()
      .from(billingIdentities)
      .where(eq(billingIdentities.stripeSubscriptionId, subscription))
      .get();
    if (bySubscription) return bySubscription;
  }
  if (!customer) return null;
  return db
    .select()
    .from(billingIdentities)
    .where(eq(billingIdentities.stripeCustomerId, customer))
    .get();
}

async function applyState(
  db: DbClient,
  event: StripeEvent,
  now: string
): Promise<{ clanId?: number; status?: string }> {
  const object = record(event.data?.object);
  const type = event.type || "";

  if (type === "checkout.session.completed") {
    const reference = typeof object.client_reference_id === "string" ? object.client_reference_id : "";
    const metadata = record(object.metadata);
    const rawClanId = reference.startsWith("clan:") ? reference.slice(5) : metadata.clan_id;
    const clanId = typeof rawClanId === "string" ? Number(rawClanId) : Number(rawClanId);
    if (!Number.isInteger(clanId) || clanId <= 0) return {};

    const customer = customerId(object.customer);
    const subscription = customerId(object.subscription);
    await db
      .update(billingIdentities)
      .set({
        stripeCustomerId: customer,
        stripeSubscriptionId: subscription,
        billingPlan: typeof metadata.plan === "string" ? metadata.plan : null,
        currentPeriodEnd: null,
      })
      .where(eq(billingIdentities.clanId, clanId))
      .run();
    await db
      .update(clans)
      .set({ billingStatus: "active", statusReason: null, billingStatusChangedAt: now, updatedAt: now })
      .where(eq(clans.id, clanId))
      .run();
    return { clanId, status: "active" };
  }

  if (
    type === "customer.subscription.updated" ||
    type === "customer.subscription.deleted" ||
    type === "invoice.payment_failed" ||
    type === "invoice.payment_succeeded"
  ) {
    const identity = await findIdentity(db, object);
    if (!identity) return {};
    const deleted = type === "customer.subscription.deleted";
    const status =
      type === "invoice.payment_failed"
        ? "past_due"
        : type === "invoice.payment_succeeded"
          ? "active"
          : mapSubscriptionStatus(object.status, deleted);
    const itemsValue = record(object.items).data;
    const items = Array.isArray(itemsValue) ? itemsValue : [];
    const price = record(record(items[0]).price);
    const priceId = typeof price.id === "string" ? price.id : null;

    await db
      .update(billingIdentities)
      .set({
        stripeSubscriptionId:
          typeof object.id === "string" &&
          type !== "invoice.payment_failed" &&
          type !== "invoice.payment_succeeded"
            ? object.id
            : identity.stripeSubscriptionId,
        billingPlan: priceId ?? identity.billingPlan,
        currentPeriodEnd: unixToIso(object.current_period_end) ?? identity.currentPeriodEnd,
      })
      .where(eq(billingIdentities.id, identity.id))
      .run();
    await db
      .update(clans)
      .set({ billingStatus: status, statusReason: null, billingStatusChangedAt: now, updatedAt: now })
      .where(eq(clans.id, identity.clanId))
      .run();
    return { clanId: identity.clanId, status };
  }

  return {};
}

export interface ProcessEventResult {
  duplicate: boolean;
  clanId?: number;
  status?: string;
}

export async function processStripeEvent(
  db: DbClient,
  event: StripeEvent,
  now = new Date().toISOString()
): Promise<ProcessEventResult> {
  if (typeof event.id !== "string" || !event.id || typeof event.type !== "string" || !event.type) {
    throw new Error("Invalid Stripe event");
  }
  const existing = await db
    .select({ id: billingEvents.id })
    .from(billingEvents)
    .where(eq(billingEvents.id, event.id))
    .get();
  if (existing) return { duplicate: true };

  const applied = await applyState(db, event, now);
  await db
    .insert(billingEvents)
    .values({ id: event.id, type: event.type, clanId: applied.clanId ?? null, processedAt: now })
    .run();
  if (applied.clanId) {
    await db
      .insert(auditEntries)
      .values({
        clanId: applied.clanId,
        actorType: "stripe",
        actorId: null,
        action: event.type,
        targetType: "billing",
        targetId: applied.clanId,
        newValues: JSON.stringify({ billing_status: applied.status ?? null }),
        createdAt: now,
      })
      .run();
  }
  return { duplicate: false, ...applied };
}

export async function hasProcessedEvent(db: DbClient, id: string): Promise<boolean> {
  const row = await db.select({ id: billingEvents.id }).from(billingEvents).where(eq(billingEvents.id, id)).get();
  return !!row;
}
