import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as s from "../src/schema.js";
import * as admin from "../src/core/admin.js";
import {
  listClanAuditEntries,
  listInstanceAuditEntries,
} from "../src/core/audit.js";
import {
  closeD1,
  makeD1Database,
  makeSqliteDatabase,
  type TestDatabase,
} from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`audit views (${backend.name})`, () => {
    let db: TestDatabase;

    beforeAll(async () => {
      db = await backend.make();
    });

    afterAll(async () => {
      await db.close();
    });

    beforeEach(async () => {
      if (backend.name === "d1") {
        await closeD1();
        db = await backend.make();
      } else {
        await db.reset();
      }
      await db.db.insert(s.clans).values({ id: 2, slug: "beta", name: "Beta" }).run();
      await db.db.insert(s.auditEntries).values([
        {
          clanId: 1,
          actorType: "member",
          actorId: 10,
          action: "clan.ownership_transfer",
          targetType: "member",
          targetId: 11,
          reason: "alpha handoff",
          oldValues: JSON.stringify({ owner: 10 }),
          newValues: JSON.stringify({ owner: 11 }),
          createdAt: "2026-01-02T00:00:00Z",
        },
        {
          clanId: 1,
          actorType: "operator",
          actorId: 1,
          action: "operator.override.status",
          targetType: "clan",
          targetId: 1,
          reason: "alpha support",
          createdAt: "2026-01-01T00:00:00Z",
        },
        {
          clanId: 2,
          actorType: "operator",
          actorId: 1,
          action: "operator.override.quota",
          targetType: "clan",
          targetId: 2,
          reason: "beta support",
          createdAt: "2026-01-03T00:00:00Z",
        },
        {
          clanId: null,
          actorType: "operator",
          actorId: 1,
          action: "clan.delete",
          targetType: "clan",
          targetId: 2,
          reason: "deleted clan",
          createdAt: "2026-01-04T00:00:00Z",
        },
      ]).run();
    });

    it("lists only entries belonging to the requested clan", async () => {
      const entries = await listClanAuditEntries(db.db, 1);
      expect(entries.map((entry) => entry.action)).toEqual([
        "clan.ownership_transfer",
        "operator.override.status",
      ]);
      expect(entries.every((entry) => entry.clanId === 1)).toBe(true);
    });

    it("lists every clan entry for instance-wide operators", async () => {
      const entries = await listInstanceAuditEntries(db.db);
      expect(entries.map((entry) => entry.action)).toEqual([
        "clan.delete",
        "operator.override.quota",
        "clan.ownership_transfer",
        "operator.override.status",
      ]);
    });

    it("parses values and filters by action, query, range, and limit", async () => {
      const [entry] = await listClanAuditEntries(db.db, 1, { action: "clan.ownership_transfer" });
      expect(entry.oldValues).toEqual({ owner: 10 });
      expect(entry.newValues).toEqual({ owner: 11 });
      expect((await listClanAuditEntries(db.db, 1, { query: "alpha handoff" })).map((e) => e.action)).toEqual([
        "clan.ownership_transfer",
      ]);
      expect((await listInstanceAuditEntries(db.db, { from: "2026-01-03" })).map((e) => e.action)).toEqual([
        "clan.delete",
        "operator.override.quota",
      ]);
      expect(await listInstanceAuditEntries(db.db, { limit: 2 })).toHaveLength(2);
    });

    it("records role changes with actor, target, and old/new role", async () => {
      const [actor] = await db.db
        .insert(s.users)
        .values({ clanId: 1, name: "Ada", isAdmin: true, loginEnabled: true })
        .returning()
        .all();
      const [target] = await db.db
        .insert(s.users)
        .values({ clanId: 1, name: "Kid", loginEnabled: true })
        .returning()
        .all();
      const [role] = await db.db
        .insert(s.membersRoles)
        .values({ clanId: 1, name: "Editor" })
        .returning()
        .all();

      await admin.updateMember(db.db, target!.id!, { role_id: role!.id! }, 1, actor!.id!);

      const [entry] = await listClanAuditEntries(db.db, 1, { action: "clan.member.role_change" });
      expect(entry.actorId).toBe(actor!.id);
      expect(entry.targetId).toBe(target!.id);
      expect(entry.oldValues).toEqual({ roleId: null, isAdmin: false });
      expect(entry.newValues).toEqual({ roleId: role!.id, isAdmin: false });
    });
  });
}
