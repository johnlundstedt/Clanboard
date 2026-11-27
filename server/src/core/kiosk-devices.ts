import { and, eq } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { auditEntries, clans, kioskDevices, users } from "../schema.js";
import { badRequest, forbidden, notFound } from "./errors.js";
import { getClanAccess } from "./clan-status.js";
import { getClanById, resolveClanBySlug } from "./clans.js";
import { hashToken, isExpired, randomToken } from "./tokens.js";

const PAIRING_TOKEN_BYTES = 9;
const PAIRING_TTL_MS = 15 * 60 * 1000;

export interface KioskDeviceView {
  id: number;
  userId: number;
  label: string;
  status: string;
  pairedAt: string | null;
  revokedAt: string | null;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface PairingCredential {
  token: string;
  code: string;
  pairingUrl: string;
  expiresAt: string;
}

export function formatPairingCode(token: string): string {
  return token.toUpperCase().replace(/(.{4})/g, "$1-").replace(/-$/, "");
}

export function normalizePairingCode(value: unknown): string {
  return String(value || "")
    .toLowerCase()
    .replace(/[^0-9a-f]/g, "");
}

function view(row: typeof kioskDevices.$inferSelect): KioskDeviceView {
  return {
    id: row.id,
    userId: row.userId,
    label: row.label,
    status: row.status,
    pairedAt: row.pairedAt,
    revokedAt: row.revokedAt,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
  };
}

function cleanLabel(value: unknown): string {
  const label = String(value || "").trim();
  if (!label || label.length > 80) throw badRequest("Label must be 1–80 characters");
  return label;
}

async function assertPairingAllowed(db: DbClient, clanId: number): Promise<void> {
  const access = await getClanAccess(db, clanId);
  if (!access || access.readOnly || access.disabled) {
    throw forbidden("Wall displays cannot be changed while this clan is restricted");
  }
}

async function findDevice(db: DbClient, id: number, clanId: number) {
  if (!Number.isInteger(id) || id <= 0) return null;
  const row = await db
    .select()
    .from(kioskDevices)
    .where(and(eq(kioskDevices.id, id), eq(kioskDevices.clanId, clanId)))
    .get();
  return row ?? null;
}

async function audit(
  db: DbClient,
  input: {
    clanId: number;
    actorUserId: number;
    action: string;
    targetId: number;
    oldValues: Record<string, unknown>;
    newValues: Record<string, unknown>;
    now: string;
  }
): Promise<void> {
  await db
    .insert(auditEntries)
    .values({
      clanId: input.clanId,
      actorType: "member",
      actorId: input.actorUserId,
      action: input.action,
      targetType: "kiosk_device",
      targetId: input.targetId,
      oldValues: JSON.stringify(input.oldValues),
      newValues: JSON.stringify(input.newValues),
      createdAt: input.now,
    })
    .run();
}

async function issueCredential(db: DbClient, clanId: number): Promise<PairingCredential> {
  const clan = await getClanById(db, clanId);
  if (!clan) throw notFound("Clan not found");
  const token = randomToken(PAIRING_TOKEN_BYTES);
  return {
    token,
    code: formatPairingCode(token),
    pairingUrl: `/c/${clan.slug}/kiosk/pair?token=${token}`,
    expiresAt: new Date(Date.now() + PAIRING_TTL_MS).toISOString(),
  };
}

export async function listKioskDevices(db: DbClient, clanId: number): Promise<KioskDeviceView[]> {
  const rows = await db
    .select()
    .from(kioskDevices)
    .where(eq(kioskDevices.clanId, clanId))
    .all();
  return rows.map(view);
}

export async function createKioskDevice(
  db: DbClient,
  input: { label?: unknown },
  clanId: number,
  actorUserId: number
): Promise<{ device: KioskDeviceView; credential: PairingCredential }> {
  await assertPairingAllowed(db, clanId);
  const label = cleanLabel(input.label);
  const credential = await issueCredential(db, clanId);
  const tokenHash = await hashToken(credential.token);
  const now = new Date().toISOString();

  const hiddenUser = await db
    .insert(users)
    .values({
      clanId,
      name: label,
      isKiosk: true,
      systemAccount: true,
      passwordHash: null,
      loginEnabled: false,
    })
    .returning()
    .get();

  const device = await db
    .insert(kioskDevices)
    .values({
      clanId,
      userId: hiddenUser.id,
      label,
      status: "pending",
      tokenHash,
      expiresAt: credential.expiresAt,
    })
    .returning()
    .get();

  await audit(db, {
    clanId,
    actorUserId,
    action: "clan.kiosk_device.create",
    targetId: device.id,
    oldValues: {},
    newValues: { label, status: "pending", userId: hiddenUser.id },
    now,
  });

  return { device: view(device), credential };
}

export async function renameKioskDevice(
  db: DbClient,
  id: number,
  label: unknown,
  clanId: number,
  actorUserId: number
): Promise<KioskDeviceView> {
  const existing = await findDevice(db, id, clanId);
  if (!existing) throw notFound("Wall display not found");
  const nextLabel = cleanLabel(label);
  const now = new Date().toISOString();
  const updated = await db
    .update(kioskDevices)
    .set({ label: nextLabel })
    .where(and(eq(kioskDevices.id, id), eq(kioskDevices.clanId, clanId)))
    .returning()
    .get();
  await db.update(users).set({ name: nextLabel }).where(eq(users.id, existing.userId)).run();
  await audit(db, {
    clanId,
    actorUserId,
    action: "clan.kiosk_device.rename",
    targetId: id,
    oldValues: { label: existing.label },
    newValues: { label: nextLabel },
    now,
  });
  return view(updated);
}

export async function regenerateKioskDevice(
  db: DbClient,
  id: number,
  clanId: number,
  actorUserId: number
): Promise<{ device: KioskDeviceView; credential: PairingCredential }> {
  await assertPairingAllowed(db, clanId);
  const existing = await findDevice(db, id, clanId);
  if (!existing) throw notFound("Wall display not found");
  const credential = await issueCredential(db, clanId);
  const tokenHash = await hashToken(credential.token);
  const status = existing.status === "revoked" ? "pending" : existing.status;
  const now = new Date().toISOString();
  const updated = await db
    .update(kioskDevices)
    .set({
      status,
      tokenHash,
      expiresAt: credential.expiresAt,
      revokedAt: status === "pending" ? null : existing.revokedAt,
    })
    .where(and(eq(kioskDevices.id, id), eq(kioskDevices.clanId, clanId)))
    .returning()
    .get();
  await audit(db, {
    clanId,
    actorUserId,
    action: "clan.kiosk_device.regenerate",
    targetId: id,
    oldValues: { status: existing.status, expiresAt: existing.expiresAt },
    newValues: { status, expiresAt: credential.expiresAt },
    now,
  });
  return { device: view(updated), credential };
}

export async function revokeKioskDevice(
  db: DbClient,
  id: number,
  clanId: number,
  actorUserId: number
): Promise<KioskDeviceView> {
  const existing = await findDevice(db, id, clanId);
  if (!existing) throw notFound("Wall display not found");
  const now = new Date().toISOString();
  const updated = await db
    .update(kioskDevices)
    .set({ status: "revoked", revokedAt: now, tokenHash: null, expiresAt: null })
    .where(and(eq(kioskDevices.id, id), eq(kioskDevices.clanId, clanId)))
    .returning()
    .get();
  await audit(db, {
    clanId,
    actorUserId,
    action: "clan.kiosk_device.revoke",
    targetId: id,
    oldValues: { status: existing.status, pairedAt: existing.pairedAt },
    newValues: { status: "revoked", revokedAt: now },
    now,
  });
  return view(updated);
}

export async function findPairingDevice(
  db: DbClient,
  token: unknown,
  slug: unknown
): Promise<{ clanId: number; device: KioskDeviceView } | null> {
  const value = normalizePairingCode(token);
  if (!/^[0-9a-f]{18}$/.test(value)) return null;
  const clan = await resolveClanBySlug(db, slug);
  if (!clan) return null;
  const tokenHash = await hashToken(value);
  const row = await db
    .select()
    .from(kioskDevices)
    .where(and(eq(kioskDevices.clanId, clan.id), eq(kioskDevices.tokenHash, tokenHash)))
    .get();
  if (!row || row.status === "revoked" || isExpired(row.expiresAt)) return null;
  return { clanId: clan.id, device: view(row) };
}

export async function consumePairingCredential(
  db: DbClient,
  token: unknown,
  slug: unknown
): Promise<{ clanId: number; userId: number; deviceId: number } | null> {
  const match = await findPairingDevice(db, token, slug);
  if (!match) return null;
  await assertPairingAllowed(db, match.clanId);
  const now = new Date().toISOString();
  await db
    .update(kioskDevices)
    .set({ status: "paired", pairedAt: now, tokenHash: null, expiresAt: null })
    .where(and(eq(kioskDevices.id, match.device.id), eq(kioskDevices.clanId, match.clanId)))
    .run();
  return { clanId: match.clanId, userId: match.device.userId, deviceId: match.device.id };
}

export async function assertKioskDeviceSession(
  db: DbClient,
  deviceId: number,
  clanId: number
): Promise<boolean> {
  if (!Number.isInteger(deviceId) || deviceId <= 0) return false;
  const row = await db
    .select({ clanId: kioskDevices.clanId, status: kioskDevices.status })
    .from(kioskDevices)
    .where(eq(kioskDevices.id, deviceId))
    .get();
  if (!row || row.clanId !== clanId || row.status !== "paired") return false;
  await db
    .update(kioskDevices)
    .set({ lastSeenAt: new Date().toISOString() })
    .where(and(eq(kioskDevices.id, deviceId), eq(kioskDevices.clanId, clanId)))
    .run();
  return true;
}
