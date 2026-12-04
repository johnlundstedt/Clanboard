import { asc, eq } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { getBillingSummary, type FetchLike } from "./billing.js";
import type { DbClient } from "./db.js";
import { assertOperator } from "./operators.js";
import { getClanOwner } from "./ownership.js";
import { getClanQuotas } from "./quotas.js";
import {
  billingIdentities,
  calendarConnections,
  clans,
  listItems,
  lists,
  tasks,
  users,
} from "../schema.js";

export interface OperatorClanFilters {
  query?: string;
  status?: string;
  plan?: string;
}

interface Usage {
  members: number;
  memberQuota: number;
  tasks: number;
  lists: number;
  listItems: number;
  calendars: number;
  calendarQuota: number;
  uploadQuota: number;
}

type ClanScopedTable = SQLiteTable & { id: unknown; clanId: unknown };

async function countRows(
  db: DbClient,
  table: ClanScopedTable,
  clanId: number
): Promise<number> {
  const rows = await db
    .select({ id: table.id as never })
    .from(table)
    .where(eq(table.clanId as never, clanId))
    .all();
  return rows.length;
}

async function usageFor(db: DbClient, clanId: number): Promise<Usage> {
  const [quotas, members, taskCount, listCount, itemCount, calendarCount] = await Promise.all([
    getClanQuotas(db, clanId),
    countRows(db, users, clanId),
    countRows(db, tasks, clanId),
    countRows(db, lists, clanId),
    countRows(db, listItems, clanId),
    countRows(db, calendarConnections, clanId),
  ]);
  return {
    members,
    memberQuota: quotas.members,
    tasks: taskCount,
    lists: listCount,
    listItems: itemCount,
    calendars: calendarCount,
    calendarQuota: quotas.calendars,
    uploadQuota: quotas.uploadBytes,
  };
}

export async function listOperatorClans(
  db: DbClient,
  operatorId: number,
  filters: OperatorClanFilters = {}
) {
  await assertOperator(db, operatorId);
  const rows = await db
    .select({
      id: clans.id,
      name: clans.name,
      operationalStatus: clans.operationalStatus,
      billingStatus: clans.billingStatus,
      statusReason: clans.statusReason,
      billingEmail: billingIdentities.email,
      plan: billingIdentities.billingPlan,
      priceMonthly: clans.priceMonthly,
      priceYearly: clans.priceYearly,
      currency: clans.currency,
    })
    .from(clans)
    .leftJoin(billingIdentities, eq(billingIdentities.clanId, clans.id))
    .orderBy(asc(clans.id))
    .all();

  const query = (filters.query ?? "").trim().toLowerCase();
  const status = (filters.status ?? "").trim().toLowerCase();
  const plan = (filters.plan ?? "").trim().toLowerCase();
  const results: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const owner = await getClanOwner(db, row.id);
    const loginEmails = await db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.clanId, row.id))
      .all();
    const usage = await usageFor(db, row.id);
    const item = {
      id: row.id,
      name: row.name,
      operational_status: row.operationalStatus,
      billing_status: row.billingStatus,
      status_reason: row.statusReason,
      support_note: row.statusReason,
      billing_email: row.billingEmail,
      owner,
      plan: row.plan ?? "none",
      prices: {
        monthly: { amount: row.priceMonthly, currency: row.currency },
        yearly: { amount: row.priceYearly, currency: row.currency },
      },
      usage,
    };
    const haystack = [
      row.name,
      row.billingEmail,
      owner?.name,
      owner?.email,
      ...loginEmails.map((entry) => entry.email),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (query && !haystack.includes(query)) continue;
    if (status && status !== row.billingStatus && status !== row.operationalStatus) continue;
    if (plan && item.plan !== plan) continue;
    results.push(item);
  }
  return results;
}

export async function getOperatorClanDetail(
  db: DbClient,
  operatorId: number,
  clanId: number,
  input: { fetchImpl?: FetchLike } = {}
) {
  await assertOperator(db, operatorId);
  const summary = await getBillingSummary(db, clanId, input);
  const clan = await db
    .select({ id: clans.id, name: clans.name })
    .from(clans)
    .where(eq(clans.id, clanId))
    .get();
  return {
    ...summary,
    clan: { id: clan!.id, name: clan!.name },
    owner: await getClanOwner(db, clanId),
    usage: await usageFor(db, clanId),
  };
}
