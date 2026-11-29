import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createRole,
  deleteMember,
  getAdminSettings,
  listMembers,
  listRoles,
  memberExists,
  unlockMember,
  setMemberModules,
  updateAdminSettings,
  updateMember,
  updateRole,
  createMember,
} from "../src/core/admin.js";
import { getMemberModules } from "../src/core/admin.js";
import { findLoginUser } from "../src/core/auth.js";
import { listConnections, getEvents, updateConnection, deleteConnection } from "../src/core/calendar.js";
import {
  addItem,
  deleteList,
  listLists,
  moveItem,
  removeItem,
  toggleItem,
  updateItem,
} from "../src/core/lists.js";
import { getWeek, setEntry } from "../src/core/mealplan.js";
import {
  completeTask,
  assignTask,
  deleteTask,
  listCategories,
  listTasks,
} from "../src/core/tasks.js";
import { getDashboard } from "../src/core/dashboard.js";
import { createHoliday, deleteHoliday, listHolidays, updateHoliday } from "../src/core/holidays.js";
import {
  calendarCache,
  calendarConnections,
  clans,
  holidays,
  listItems,
  lists,
  taskAssignees,
  taskCategories,
  taskOccurrences,
  tasks,
  users,
} from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

async function seed(db: TestDatabase) {
  await db.reset();
  await db.db.insert(clans).values({ id: 2, name: "Second" }).run();
  const [first, second] = await db.db
    .insert(users)
    .values([
      { clanId: 1, name: "Clan one admin", isAdmin: true },
      { clanId: 2, name: "Clan two admin", isAdmin: true },
    ])
    .returning();
  return {
    one: { id: first.id, is_admin: true, clanId: 1 },
    two: { id: second.id, is_admin: true, clanId: 2 },
    rowOne: first,
    rowTwo: second,
  };
}

describe.each([
  ["sqlite", makeSqliteDatabase],
  ["d1", makeD1Database],
] as const)("cross-tenant isolation (%s)", (name, makeDatabase) => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await makeDatabase();
  });

  afterAll(async () => {
    if (db) await db.close();
    if (name === "d1") await closeD1();
  });

  it("isolates task reads, writes, deletes, assignees and categories", async () => {
    const { one, two } = await seed(db);
    const [catOne, catTwo] = await db.db
      .insert(taskCategories)
      .values([
        { clanId: 1, name: "Shared name" },
        { clanId: 2, name: "Shared name" },
      ])
      .returning();
    const [taskOne, taskTwo] = await db.db
      .insert(tasks)
      .values([
        { clanId: 1, name: "Foreign chore", categoryId: catOne.id },
        { clanId: 2, name: "Own chore", categoryId: catTwo.id },
      ])
      .returning();
    await db.db
      .insert(taskAssignees)
      .values([
        { clanId: 1, taskId: taskOne.id, userId: one.id },
        { clanId: 2, taskId: taskTwo.id, userId: two.id },
      ])
      .run();
    await db.db
      .insert(taskOccurrences)
      .values([
        { clanId: 1, taskId: taskOne.id, occurrenceDate: "2026-01-01" },
        { clanId: 2, taskId: taskTwo.id, occurrenceDate: "2026-01-01" },
      ])
      .run();

    expect((await listTasks(db.db, two, {}, 2)).map((t) => t.name)).toEqual(["Own chore"]);
    expect((await listCategories(db.db, 2)).map((c) => c.id)).toEqual([catTwo.id]);
    await expect(completeTask(db.db, two, taskOne.id, undefined, 2)).rejects.toThrow(/Not found/);
    await expect(deleteTask(db.db, two, taskOne.id, 2)).rejects.toThrow(/Not found/);
    await expect(assignTask(db.db, two, taskTwo.id, { user_ids: [one.id] }, 2)).rejects.toThrow(
      /assigning tasks to that person/
    );

    const assignees = await db.db
      .select()
      .from(taskAssignees)
      .where(eq(taskAssignees.taskId, taskTwo.id))
      .all();
    expect(assignees).toMatchObject([{ clanId: 2, userId: two.id }]);
  });

  it("isolates list and meal plan reads, writes and deletes", async () => {
    await seed(db);
    const [listOne, listTwo] = await db.db
      .insert(lists)
      .values([
        { clanId: 1, name: "Shopping" },
        { clanId: 2, name: "Shopping" },
      ])
      .returning();
    const [itemOne, itemTwo] = await db.db
      .insert(listItems)
      .values([
        { clanId: 1, listId: listOne.id, text: "Foreign milk" },
        { clanId: 2, listId: listTwo.id, text: "Own milk" },
      ])
      .returning();

    const ownLists = await listLists(db.db, 2);
    expect(ownLists.map((l) => l.id)).toEqual([listTwo.id]);
    expect(ownLists[0]?.items?.map((i) => i.text)).toEqual(["Own milk"]);

    await toggleItem(db.db, itemOne.id, true, 2);
    await expect(updateItem(db.db, itemOne.id, "hacked", 2)).rejects.toThrow(/item not found/);
    await expect(moveItem(db.db, itemOne.id, listTwo.id, 2)).rejects.toThrow(/item not found/);
    await removeItem(db.db, itemOne.id, 2);
    await deleteList(db.db, listOne.id, 2);

    expect(await db.db.select().from(listItems).where(eq(listItems.id, itemOne.id)).get()).toMatchObject({
      clanId: 1,
      text: "Foreign milk",
      checked: false,
    });
    expect(await db.db.select().from(lists).where(eq(lists.id, listOne.id)).get()).toBeTruthy();

    await setEntry(db.db, "2026-01-05", "dinner", "Rice", 1);
    await setEntry(db.db, "2026-01-05", "dinner", "Tacos", 2);
    expect((await getWeek(db.db, "2026-01-05", 2)).entries.map((e) => e.text)).toEqual(["Tacos"]);
    await setEntry(db.db, "2026-01-05", "dinner", "", 2);
    expect((await getWeek(db.db, "2026-01-05", 1)).entries.map((e) => e.text)).toEqual(["Rice"]);
    expect((await getWeek(db.db, "2026-01-05", 2)).entries).toEqual([]);
  });

  it("isolates calendar connections, cached events and id-based mutations", async () => {
    await seed(db);
    const [connOne, connTwo] = await db.db
      .insert(calendarConnections)
      .values([
        { clanId: 1, calendarId: "foreign@example.com", label: "Foreign" },
        { clanId: 2, calendarId: "own@example.com", label: "Own" },
      ])
      .returning();
    const [eventOne, eventTwo] = await db.db
      .insert(calendarCache)
      .values([
        { clanId: 1, connectionId: connOne.id, eventId: "foreign", summary: "Foreign event", startAt: "2999-01-01T10:00:00Z" },
        { clanId: 2, connectionId: connTwo.id, eventId: "own", summary: "Own event", startAt: "2999-01-01T11:00:00Z" },
      ])
      .returning();

    expect((await listConnections(db.db, 2)).map((c) => c.id)).toEqual([connTwo.id]);
    expect(
      (await getEvents(db.db, "2000-01-01", "4000-01-01", undefined, 2)).map((e) => e.summary)
    ).toEqual(["Own event"]);
    await expect(updateConnection(db.db, connOne.id, { label: "hacked" }, 2)).rejects.toThrow(/Not found/);
    await deleteConnection(db.db, connOne.id, 2);

    expect(await db.db.select().from(calendarConnections).where(eq(calendarConnections.id, connOne.id)).get()).toBeTruthy();
    expect(await db.db.select().from(calendarCache).where(eq(calendarCache.id, eventOne.id)).get()).toBeTruthy();
    expect(await db.db.select().from(calendarCache).where(eq(calendarCache.id, eventTwo.id)).get()).toBeTruthy();
  });

  it("isolates roles, members, overrides, settings and holidays", async () => {
    const { rowOne, rowTwo } = await seed(db);
    const roleOne = await createRole(db.db, "Parent", {}, 1);
    const roleTwo = await createRole(db.db, "Parent", {}, 2);

    expect(roleOne.id).not.toBe(roleTwo.id);
    expect((await listRoles(db.db, 2)).map((r) => r.id)).toEqual([roleTwo.id]);
    await expect(updateRole(db.db, roleOne.id, { name: "Hacked" }, 2)).rejects.toThrow(/Role not found/);
    await expect(createMember(db.db, { name: "Intruder", role_id: roleOne.id }, 2)).rejects.toThrow(
      /Role not found/
    );
    await expect(updateMember(db.db, rowOne.id, { name: "Hacked" }, 2)).rejects.toThrow(/Not found/);
    await expect(memberExists(db.db, rowOne.id, 2)).rejects.toThrow(/Not found/);
    await expect(unlockMember(db.db, rowOne.id, 2)).rejects.toThrow(/Not found/);
    await expect(getMemberModules(db.db, rowOne.id, 2)).rejects.toThrow(/Not found/);
    await expect(deleteMember(db.db, rowOne.id, 2)).rejects.toThrow(/Not found/);
    await expect(setMemberModules(db.db, rowOne.id, "tasks", false, 2)).rejects.toThrow(/Not found/);

    expect((await listMembers(db.db, 2)).map((m) => m?.id)).toEqual([rowTwo.id]);
    await setMemberModules(db.db, rowTwo.id, "tasks", false, 2);
    expect(await getMemberModules(db.db, rowTwo.id, 2)).toEqual({ overrides: { tasks: false } });
    await expect(getMemberModules(db.db, rowTwo.id, 1)).rejects.toThrow(/Not found/);

    expect(await db.db.select().from(users).where(eq(users.id, rowOne.id)).get()).toBeTruthy();

    await updateAdminSettings(db.db, { family_name: "One" }, 1);
    await updateAdminSettings(db.db, { family_name: "Two" }, 2);
    expect((await getAdminSettings(db.db, 1)).family_name).toBe("One");
    expect((await getAdminSettings(db.db, 2)).family_name).toBe("Two");

    const holidayOne = await createHoliday(db.db, { name: "Shared Day", date: "2026-12-25" }, 1);
    const holidayTwo = await createHoliday(db.db, { name: "Shared Day", date: "2026-12-25" }, 2);
    expect((await listHolidays(db.db, 2)).map((h) => h.id)).toEqual([holidayTwo.id]);
    await expect(updateHoliday(db.db, holidayOne.id, { name: "Hacked" }, 2)).rejects.toThrow(/not found/);
    await deleteHoliday(db.db, holidayOne.id, 2);
    expect(await db.db.select().from(holidays).where(eq(holidays.id, holidayOne.id)).get()).toBeTruthy();
  });

  it("isolates dashboard aggregation and login lookups", async () => {
    const { rowOne } = await seed(db);
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const mmdd = `${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}`;
    const birthday = `2000-${mmdd}`;
    const today = new Date().toISOString().slice(0, 10);

    await db.db
      .insert(users)
      .values([
        { clanId: 1, name: "Foreign birthday", birthday },
        { clanId: 2, name: "Own birthday", birthday },
      ])
      .run();
    await db.db
      .insert(tasks)
      .values([
        { clanId: 1, name: "Foreign unassigned" },
        { clanId: 2, name: "Own unassigned" },
      ])
      .run();
    await setEntry(db.db, today, "dinner", "Foreign soup", 1);
    await setEntry(db.db, today, "dinner", "Own tacos", 2);
    const [conn] = await db.db
      .insert(calendarConnections)
      .values({ clanId: 2, calendarId: "own@example.com", label: "Own" })
      .returning();
    await db.db
      .insert(calendarCache)
      .values({
        clanId: 2,
        connectionId: conn.id,
        eventId: "own-event",
        summary: "Own event",
        startAt: `${today}T10:00:00Z`,
      })
      .run();

    const dashboard = await getDashboard(db.db, { timezone: "UTC" }, 2);
    expect(dashboard.upcomingBirthdays.map((b) => b.name)).toEqual(["Own birthday"]);
    expect(dashboard.children.map((c) => c.child.name)).not.toContain("Foreign birthday");
    expect(dashboard.unassigned.map((t) => t.name)).toEqual(["Own unassigned"]);
    expect(dashboard.todayMeals).toEqual({ dinner: "Own tacos" });
    expect(dashboard.upcomingEvents.map((e) => e.summary)).toEqual(["Own event"]);

    const duplicate = await db.db
      .insert(users)
      .values({
        clanId: 2,
        name: "Login two",
        email: "shared@example.com",
        passwordHash: "hash",
        loginEnabled: true,
      })
      .returning();
    expect((await findLoginUser(db.db, "shared@example.com"))?.id).toBe(duplicate[0].id);
    expect((await findLoginUser(db.db, "shared@example.com"))?.clan_id).toBe(2);
    expect(await findLoginUser(db.db, "missing@example.com")).toBeNull();
    expect(
      await db.db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.clanId, 1), eq(users.id, rowOne.id)))
        .get()
    ).toBeTruthy();
  });
});
