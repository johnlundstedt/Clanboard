import { and, asc, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { getSetting } from "./db.js";
import { clans, listItems, lists } from "../schema.js";
import { badRequest, notFound } from "./errors.js";
import { assertContentAllowed } from "./moderation.js";

interface ListItemWire {
  id: number;
  list_id: number;
  text: string;
  checked: 0 | 1;
  added_by: string | null;
  created_at: string;
}

interface ListWire {
  id: number;
  name: string;
  created_at: string;
  items?: ListItemWire[];
}

function mapItemRow(i: typeof listItems.$inferSelect): ListItemWire {
  return {
    id: i.id,
    list_id: i.listId,
    text: i.text,
    checked: i.checked ? 1 : 0,
    added_by: i.addedBy,
    created_at: i.createdAt,
  };
}

function mapListRow(l: typeof lists.$inferSelect): ListWire {
  return { id: l.id, name: l.name, created_at: l.createdAt };
}

export async function listLists(db: DbClient, clanId = 1) {
  const rows = await db
    .select()
    .from(lists)
    .where(eq(lists.clanId, clanId))
    .orderBy(asc(lists.id))
    .all();
  const items = await db
    .select()
    .from(listItems)
    .where(and(eq(listItems.clanId, clanId), isNull(listItems.deletedAt)))
    .orderBy(asc(listItems.id))
    .all();
  const byList = new Map<number, ListItemWire[]>();
  for (const i of items) {
    const arr = byList.get(i.listId) ?? [];
    arr.push(mapItemRow(i));
    byList.set(i.listId, arr);
  }
  return rows.map((l) => {
    const out = mapListRow(l);
    out.items = byList.get(l.id) ?? [];
    return out;
  });
}

export async function createList(db: DbClient, name: string | undefined, clanId = 1) {
  if (!name || !name.trim()) throw badRequest("name is required");
  await assertContentAllowed(db, clanId, name, "name");
  const [row] = await db.insert(lists).values({ clanId, name: name.trim() }).returning().all();
  const out = mapListRow(row);
  out.items = [];
  return out;
}

export async function deleteList(db: DbClient, listId: number, clanId = 1) {
  await db.delete(listItems).where(and(eq(listItems.clanId, clanId), eq(listItems.listId, listId))).run();
  await db.delete(lists).where(and(eq(lists.id, listId), eq(lists.clanId, clanId))).run();
  return { ok: true };
}

export async function addItem(db: DbClient, listId: number, text: string | undefined, clanId = 1) {
  if (!text || !text.trim()) throw badRequest("text is required");
  await assertContentAllowed(db, clanId, text, "text");
  const list = await db
    .select({ id: lists.id })
    .from(lists)
    .where(and(eq(lists.id, listId), eq(lists.clanId, clanId)))
    .get();
  if (!list) throw notFound("list not found");
  const [row] = await db
    .insert(listItems)
    .values({ clanId, listId, text: text.trim() })
    .returning()
    .all();
  return mapItemRow(row);
}

export async function toggleItem(
  db: DbClient,
  itemId: number,
  checked: unknown,
  clanId = 1
) {
  const isChecked = Boolean(checked);
  await db
    .update(listItems)
    .set({
      checked: isChecked,
      // checked_at is the clock behind the auto-delete job: when an item gets
      // checked we stamp now, and unchecking clears it so time stops counting.
      checkedAt: isChecked ? sql`(datetime('now'))` : null,
    })
    .where(and(eq(listItems.id, itemId), eq(listItems.clanId, clanId)))
    .run();
  return { ok: true };
}

export async function updateItem(
  db: DbClient,
  itemId: number,
  text: string | undefined,
  clanId = 1
) {
  if (!text || !text.trim()) throw badRequest("text is required");
  await assertContentAllowed(db, clanId, text, "text");
  const where = and(eq(listItems.id, itemId), eq(listItems.clanId, clanId));
  const existing = await db.select({ id: listItems.id }).from(listItems).where(where).get();
  if (!existing) throw notFound("item not found");
  await db.update(listItems).set({ text: text.trim() }).where(where).run();
  return { ok: true };
}

export async function moveItem(
  db: DbClient,
  itemId: number,
  listId: number | undefined,
  clanId = 1
) {
  if (!listId || !Number.isInteger(listId)) throw badRequest("listId is required");
  const where = and(eq(listItems.id, itemId), eq(listItems.clanId, clanId));
  const existing = await db.select({ id: listItems.id }).from(listItems).where(where).get();
  if (!existing) throw notFound("item not found");
  const dst = await db
    .select({ id: lists.id })
    .from(lists)
    .where(and(eq(lists.id, listId), eq(lists.clanId, clanId)))
    .get();
  if (!dst) throw notFound("list not found");
  await db.update(listItems).set({ listId }).where(where).run();
  return { ok: true };
}

export async function removeItem(db: DbClient, itemId: number, clanId = 1) {
  await db.delete(listItems).where(and(eq(listItems.id, itemId), eq(listItems.clanId, clanId))).run();
  return { ok: true };
}

// Soft-delete every checked item whose checked_at is older than `minutes`,
// returning how many rows were tombstoned. Left for the hourly background job,
// but exported + tested so a caller can run a cleanup pass directly.
export async function deleteCheckedItemsOlderThan(
  db: DbClient,
  minutes: number,
  clanId = 1
): Promise<number> {
  const res = await db
    .update(listItems)
    .set({ deletedAt: sql`(datetime('now'))` })
    .where(
      and(
        eq(listItems.clanId, clanId),
        isNull(listItems.deletedAt),
        eq(listItems.checked, true),
        isNotNull(listItems.checkedAt),
        lt(listItems.checkedAt, sql`datetime('now', ${`-${minutes} minutes`})`)
      )
    )
    .run();
  return Number(
    (res as { meta?: { changes?: unknown } })?.meta?.changes ??
      (res as { changes?: unknown })?.changes ??
      0
  );
}

// Hourly job entry: no-op unless the admin turned on the setting, then cleans
// everything past the configured threshold (default 1 hour = 60 minutes).
// Without a clan it walks every tenant, so the background job stays global.
export async function autoDeleteCheckedItems(db: DbClient, clanId?: number): Promise<number> {
  const clanIds =
    clanId === undefined
      ? (await db.select({ id: clans.id }).from(clans).all()).map((r) => r.id)
      : [clanId];
  let total = 0;
  for (const id of clanIds) {
    if ((await getSetting(db, "lists_autodelete_enabled", id)) !== "1") continue;
    const minutes = Number(await getSetting(db, "lists_autodelete_minutes", id));
    if (!Number.isFinite(minutes) || minutes <= 0) continue;
    total += await deleteCheckedItemsOlderThan(db, minutes, id);
  }
  return total;
}