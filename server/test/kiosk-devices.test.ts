import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as s from "../src/schema.js";
import { eq } from "drizzle-orm";
import * as kiosk from "../src/core/kiosk-devices.js";
import * as admin from "../src/core/admin.js";
import { listClanAuditEntries } from "../src/core/audit.js";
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
  describe(`kiosk devices (${backend.name})`, () => {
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
      await db.db.insert(s.clans).values({ id: 2, name: "Beta" }).run();
      await db.db
        .insert(s.users)
        .values({ clanId: 1, name: "Admin", isAdmin: true, loginEnabled: true })
        .run();
      await db.db
        .insert(s.users)
        .values({ clanId: 2, name: "Beta Admin", isAdmin: true, loginEnabled: true })
        .run();
    });

    it("creates a pending device with a hidden user and a usable credential", async () => {
      const created = await kiosk.createKioskDevice(db.db, { label: "Kitchen" }, 1, 1);
      expect(created.device).toMatchObject({ label: "Kitchen", status: "pending" });
      expect(created.credential.pairingUrl).toContain("/app/kiosk/pair?token=");
      expect(created.credential.code).toMatch(/^[0-9A-F]{4}/);

      const user = await db.db.select().from(s.users).where(eq(s.users.id, created.device.userId)).get();
      expect(user).toMatchObject({ isKiosk: true, systemAccount: true, loginEnabled: false });
      expect(user?.passwordHash).toBeNull();

      const match = await kiosk.findPairingDevice(db.db, created.credential.code);
      expect(match?.device.id).toBe(created.device.id);

      const members = await admin.listMembers(db.db, 1);
      expect(members.some((m) => m?.id === created.device.userId)).toBe(false);
    });

    it("treats foreign-clan device ids as not found", async () => {
      const created = await kiosk.createKioskDevice(db.db, { label: "Kitchen" }, 1, 1);
      await expect(kiosk.renameKioskDevice(db.db, created.device.id, "X", 2, 2)).rejects.toThrow(
        /not found/i
      );
      await expect(kiosk.regenerateKioskDevice(db.db, created.device.id, 2, 2)).rejects.toThrow(
        /not found/i
      );
      await expect(kiosk.revokeKioskDevice(db.db, created.device.id, 2, 2)).rejects.toThrow(
        /not found/i
      );
      expect(await kiosk.listKioskDevices(db.db, 2)).toEqual([]);
      expect(await kiosk.findPairingDevice(db.db, created.credential.token)).toMatchObject({
        clanId: 1,
        device: { id: created.device.id },
      });
    });

    it("renames without invalidating the credential and audits the change", async () => {
      const created = await kiosk.createKioskDevice(db.db, { label: "Kitchen" }, 1, 1);
      const renamed = await kiosk.renameKioskDevice(db.db, created.device.id, "Porch", 1, 1);
      expect(renamed.label).toBe("Porch");
      expect(
        (await kiosk.findPairingDevice(db.db, created.credential.token))?.device.id
      ).toBe(created.device.id);
      const entries = await listClanAuditEntries(db.db, 1, {
        action: "clan.kiosk_device.rename",
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        actorType: "member",
        actorId: 1,
        targetType: "kiosk_device",
        targetId: created.device.id,
      });
      expect(entries[0].newValues).toMatchObject({ label: "Porch" });
    });

    it("regenerates credentials while keeping paired status", async () => {
      const created = await kiosk.createKioskDevice(db.db, { label: "Kitchen" }, 1, 1);
      const paired = await kiosk.consumePairingCredential(db.db, created.credential.token);
      expect(paired).toMatchObject({ userId: created.device.userId, deviceId: created.device.id });
      expect(await kiosk.findPairingDevice(db.db, created.credential.token)).toBeNull();

      const regenerated = await kiosk.regenerateKioskDevice(db.db, created.device.id, 1, 1);
      expect(regenerated.device.status).toBe("paired");
      expect(regenerated.credential.token).not.toBe(created.credential.token);
      expect(
        (await kiosk.findPairingDevice(db.db, regenerated.credential.token))?.device.id
      ).toBe(created.device.id);
      const entries = await listClanAuditEntries(db.db, 1, {
        action: "clan.kiosk_device.regenerate",
      });
      expect(entries).toHaveLength(1);
    });

    it("rejects expired credentials", async () => {
      const created = await kiosk.createKioskDevice(db.db, { label: "Kitchen" }, 1, 1);
      await db.db
        .update(s.kioskDevices)
        .set({ expiresAt: "2000-01-01T00:00:00Z" })
        .where(eq(s.kioskDevices.id, created.device.id))
        .run();
      expect(await kiosk.findPairingDevice(db.db, created.credential.token)).toBeNull();
      expect(
        await kiosk.consumePairingCredential(db.db, created.credential.token)
      ).toBeNull();
    });

    it("rejects invalid tokens and cannot reuse a consumed credential", async () => {
      expect(await kiosk.findPairingDevice(db.db, "not-a-token")).toBeNull();
      expect(await kiosk.consumePairingCredential(db.db, "zzzzzzzzzzzzzzzzzz")).toBeNull();

      const created = await kiosk.createKioskDevice(db.db, { label: "Kitchen" }, 1, 1);
      expect(await kiosk.consumePairingCredential(db.db, created.credential.token)).toMatchObject({
        clanId: 1,
        userId: created.device.userId,
        deviceId: created.device.id,
      });
      expect(await kiosk.consumePairingCredential(db.db, created.credential.token)).toBeNull();
    });

    it("blocks creation, regeneration, and pairing while restricted but allows revocation", async () => {
      const created = await kiosk.createKioskDevice(db.db, { label: "Kitchen" }, 1, 1);
      await db.db
        .update(s.clans)
        .set({ operationalStatus: "suspended" })
        .where(eq(s.clans.id, 1))
        .run();

      await expect(kiosk.createKioskDevice(db.db, { label: "Other" }, 1, 1)).rejects.toThrow(
        /restricted/i
      );
      await expect(kiosk.regenerateKioskDevice(db.db, created.device.id, 1, 1)).rejects.toThrow(
        /restricted/i
      );
      await expect(
        kiosk.consumePairingCredential(db.db, created.credential.token)
      ).rejects.toThrow(/restricted/i);
      expect((await kiosk.revokeKioskDevice(db.db, created.device.id, 1, 1)).status).toBe(
        "revoked"
      );
    });

    it("revokes devices and rejects their sessions", async () => {
      const created = await kiosk.createKioskDevice(db.db, { label: "Kitchen" }, 1, 1);
      await kiosk.consumePairingCredential(db.db, created.credential.token);
      expect(await kiosk.assertKioskDeviceSession(db.db, created.device.id, 1)).toBe(true);

      const revoked = await kiosk.revokeKioskDevice(db.db, created.device.id, 1, 1);
      expect(revoked).toMatchObject({ status: "revoked" });
      expect(revoked.revokedAt).toBeTruthy();
      expect(await kiosk.assertKioskDeviceSession(db.db, created.device.id, 1)).toBe(false);
      expect(await kiosk.assertKioskDeviceSession(db.db, created.device.id, 2)).toBe(false);

      const entries = await listClanAuditEntries(db.db, 1, {
        action: "clan.kiosk_device.revoke",
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ actorId: 1, targetId: created.device.id });
    });

    it("audits create with the acting admin and target device", async () => {
      const created = await kiosk.createKioskDevice(db.db, { label: "Kitchen" }, 1, 1);
      const entries = await listClanAuditEntries(db.db, 1, {
        action: "clan.kiosk_device.create",
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        actorType: "member",
        actorId: 1,
        targetType: "kiosk_device",
        targetId: created.device.id,
      });
    });
  });
}
