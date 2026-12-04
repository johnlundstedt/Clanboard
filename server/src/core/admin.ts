import { and, eq, sql } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { getSetting, setSetting } from "./db.js";
import { auditEntries, clans, membersRoles, modules, roleModules, taskAssignees, userModules, users } from "../schema.js";
import { badRequest, HttpError, notFound } from "./errors.js";
import { normalizeEmail } from "./email-address.js";
import { publicUser, hashPassword, validateNewPassword, generateTemporaryPassword, normalizeTheme, resetPassword, type AuthUserRow } from "./auth.js";
import {
  emailConfigured,
  sendTemporaryPasswordEmail,
  sendWelcomeEmail,
  siteUrlInfo,
  type SiteUrlSource,
} from "./email.js";
import { getConfig } from "./config.js";
import { ROLE_CAPABILITIES } from "./role-caps.js";
import {
  getRole,
  roleWithGrants,
  setMemberModule,
  type RoleWire,
} from "./members.js";
import { DEFAULT_HOLIDAY_LOOKAHEAD_DAYS } from "./holidays.js";
import { assertContentAllowed } from "./moderation.js";
import { clampSpeechRate, normalizeSpeechRate } from "./speech.js";
import { assertAnotherAdminRemains, getClanOwner, syncClanOwnerEmail } from "./ownership.js";
import { getClanById, setClanName } from "./clans.js";

export { getRole, listRoleGrants, roleWithGrants } from "./members.js";

// Modules a role can toggle + configure capabilities for (Home/Admin are locked).
const ROLE_MODULES = ["tasks", "lists", "meal-plan", "calendar"];

// Indexable view of the capability catalog keyed by module name.
const CAPS: Record<string, readonly string[]> = ROLE_CAPABILITIES as unknown as Record<string, readonly string[]>;

// Human labels for each capability (used by the admin UI checkboxes).
const CAP_LABELS: Record<string, Record<string, string>> = {
  tasks: {
    view_others: "View other's tasks",
    create: "Add new tasks",
    create_unassigned: "Add new unassigned tasks",
    assign_self: "Assign tasks to myself",
    assign_others: "Assign tasks to others",
    volunteer: "Volunteer for an unassigned task",
    reassign: "Reassign tasks to another user",
    edit: "Modify an existing task",
    delete: "Delete a task",
    update_deadline: "Update the deadline",
    complete_own: "Mark my own tasks complete",
    complete_others: "Mark other's tasks complete",
    review: "Review a task and confirm it's done",
  },
  "meal-plan": {
    edit: "Modify the meal plan",
  },
  lists: {
    create_lists: "Create a list",
    delete_lists: "Delete a list",
    add_items: "Add an item to a list",
    remove_items: "Remove an item from a list",
    complete_items: "Mark a list item as complete",
  },
};

// The catalog endpoint payload: per module, the (key, label) capability pairs.
export function roleCapabilities() {
  return {
    modules: ROLE_MODULES.map((name) => ({
      name,
      caps: (CAPS[name] || []).map((cap) => ({
        key: cap,
        label: CAP_LABELS[name]?.[cap] || cap,
      })),
    })),
  };
}

// Default capabilities per role for each module a role can grant. Keys are
// capability names from ROLE_CAPABILITIES; true grants, false denies. Modules
// not listed for a role stay off (the role matrix gates access entirely).
const DEFAULT_ROLES: Record<string, Record<string, Record<string, boolean>>> = {
  Parent: {
    tasks: { view_others: true, create: true, create_unassigned: true, assign_self: true, assign_others: true, volunteer: true, reassign: true, edit: true, delete: true, update_deadline: true, complete_own: true, complete_others: true, review: true },
    "meal-plan": { edit: true },
    lists: { create_lists: true, delete_lists: true, add_items: true, remove_items: true, complete_items: true },
    calendar: {},
  },
  "Older Kids": {
    tasks: { view_others: true, create: true, create_unassigned: true, assign_self: true, assign_others: false, volunteer: true, reassign: false, edit: true, delete: true, update_deadline: true, complete_own: true, complete_others: false, review: false },
    "meal-plan": { edit: false },
    lists: { create_lists: true, delete_lists: false, add_items: true, remove_items: false, complete_items: true },
    calendar: {},
  },
  "Younger Kids": {
    tasks: { view_others: false, create: false, create_unassigned: false, assign_self: true, assign_others: false, volunteer: true, reassign: false, edit: false, delete: false, update_deadline: false, complete_own: true, complete_others: false, review: false },
    "meal-plan": { edit: false },
    lists: { create_lists: false, delete_lists: false, add_items: true, remove_items: false, complete_items: true },
    calendar: {},
  },
  Kiosk: {
    tasks: { view_others: true, create: false, create_unassigned: false, assign_self: true, assign_others: false, volunteer: true, reassign: false, edit: false, delete: false, update_deadline: false, complete_own: true, complete_others: true, review: false },
    "meal-plan": { edit: false },
    lists: { create_lists: false, delete_lists: false, add_items: true, remove_items: false, complete_items: true },
    calendar: {},
  },
};

function defaultRoleModule(name: string) {
  const caps = CAPS[name] || [];
  return {
    name,
    enabled: true,
    caps: Object.fromEntries(caps.map((c) => [c, true])),
  };
}

export interface RoleSeed {
  name: string;
  modules: Array<{ name: string; enabled: boolean; caps: string }>;
}

export function roleSeedData(): RoleSeed[] {
  return Object.entries(DEFAULT_ROLES).map(([roleName, roleCfg]) => ({
    name: roleName,
    modules: Object.entries(roleCfg).map(([moduleName, moduleCfg]) => ({
      name: moduleName,
      enabled: true,
      caps: JSON.stringify(
        Object.fromEntries(
          (CAPS[moduleName] || []).map((cap) => [cap, moduleCfg[cap] === true])
        )
      ),
    })),
  }));
}

export async function seedDefaultRoles(db: DbClient, clanId?: number) {
  const clanIds =
    clanId === undefined
      ? (await db.select({ id: clans.id }).from(clans).all()).map((r) => r.id)
      : [clanId];
  for (const id of clanIds) {
    const count = await db
      .select({ n: sql`COUNT(*)` })
      .from(membersRoles)
      .where(eq(membersRoles.clanId, id))
      .get();
    if (count?.n) continue;

    for (const role of roleSeedData()) {
      const inserted = await db
        .insert(membersRoles)
        .values({ clanId: id, name: role.name })
        .returning({ id: membersRoles.id })
        .get();
      for (const module of role.modules) {
        await db
          .insert(roleModules)
          .values({
            clanId: id,
            roleId: inserted.id,
            name: module.name,
            enabled: module.enabled,
            caps: module.caps,
          })
          .run();
      }
    }
  }
}

// Rename a role in place, keeping its id: every member assigned to it, and
// every capability grant, follows the rename untouched. A no-op unless the old
// name is there and the new one is free, so it is safe to run at every boot.
export async function renameRole(db: DbClient, from: string, to: string, clanId?: number) {
  const clanIds =
    clanId === undefined
      ? (await db.select({ id: clans.id }).from(clans).all()).map((r) => r.id)
      : [clanId];
  for (const id of clanIds) {
    const taken = await db
      .select({ id: membersRoles.id })
      .from(membersRoles)
      .where(and(eq(membersRoles.clanId, id), eq(membersRoles.name, to)))
      .get();
    if (taken) continue;
    const old = await db
      .select({ id: membersRoles.id })
      .from(membersRoles)
      .where(and(eq(membersRoles.clanId, id), eq(membersRoles.name, from)))
      .get();
    if (!old) continue;
    await db
      .update(membersRoles)
      .set({ name: to })
      .where(and(eq(membersRoles.id, old.id), eq(membersRoles.clanId, id)))
      .run();
  }
}

interface ModuleBody {
  name?: string;
  enabled?: boolean;
  caps?: Record<string, boolean>;
}

function normalizeModules(modulesBody: unknown) {
  const list: ModuleBody[] = Array.isArray(modulesBody) ? (modulesBody as ModuleBody[]) : [];
  const byName = new Map(list.map((m) => [m.name, m]));
  return ROLE_MODULES.map((name) => {
    const m = byName.get(name);
    return {
      name,
      enabled: m ? !!m.enabled : true,
      caps: { ...(defaultRoleModule(name).caps), ...(m && m.caps ? m.caps : {}) },
    };
  });
}

// --- Household settings ------------------------------------------------------
export interface AdminSettings {
  clan_name: string | null;
  latitude: string | null;
  longitude: string | null;
  weather_location: string | null;
  weather_units: string;
  tasks_enable_categories: boolean;
  lists_autodelete_enabled: boolean;
  lists_autodelete_minutes: number;
  email_configured: boolean;
  site_url: string;
  site_url_source: SiteUrlSource;
  holiday_lookahead_days: number;
  speech_rate: number;
}

export async function getAdminSettings(db: DbClient, clanId = 1): Promise<AdminSettings> {
  const site = await siteUrlInfo(db, clanId);
  return {
    clan_name: (await getClanById(db, clanId))?.name ?? null,
    latitude: await getSetting(db, "latitude", clanId),
    longitude: await getSetting(db, "longitude", clanId),
    weather_location: await getSetting(db, "weather_location", clanId),
    weather_units: (await getSetting(db, "weather_units", clanId)) || "metric",
    tasks_enable_categories: (await getSetting(db, "tasks_enable_categories", clanId)) !== "0",
    lists_autodelete_enabled: (await getSetting(db, "lists_autodelete_enabled", clanId)) === "1",
    lists_autodelete_minutes: Number(await getSetting(db, "lists_autodelete_minutes", clanId)) || 60,
    email_configured: await emailConfigured(db),
    site_url: site.url,
    site_url_source: site.source,
    holiday_lookahead_days:
      Number(await getSetting(db, "holiday_lookahead_days", clanId)) ||
      DEFAULT_HOLIDAY_LOOKAHEAD_DAYS,
    speech_rate: normalizeSpeechRate(await getSetting(db, "speech_rate", clanId)),
  };
}

function flagToStorage(value: unknown, current: string | null): string | null {
  if (value === undefined) return current;
  return value ? "1" : "0";
}

// Apply basic household settings. Empty lat/lon clears the value (null).
export async function updateAdminSettings(
  db: DbClient,
  body: Partial<AdminSettings> & Record<string, unknown>,
  clanId = 1
) {
  const { clan_name, latitude, longitude, weather_location, weather_units, tasks_enable_categories, lists_autodelete_enabled, lists_autodelete_minutes, site_url, holiday_lookahead_days, speech_rate } = body;
  // The clan name lives on the clans row (shared with signup, the header and
  // the operator portal); setClanName trims, caps, requires and moderates it.
  if (clan_name !== undefined) await setClanName(db, clanId, clan_name);
  if (latitude !== undefined) await setSetting(db, "latitude", latitude === "" || latitude == null ? null : String(latitude), clanId);
  if (longitude !== undefined) await setSetting(db, "longitude", longitude === "" || longitude == null ? null : String(longitude), clanId);
  if (weather_location !== undefined) await setSetting(db, "weather_location", String(weather_location), clanId);
  if (weather_units !== undefined) {
    const units = ["imperial", "metric", "both"].includes(String(weather_units)) ? String(weather_units) : "metric";
    await setSetting(db, "weather_units", units, clanId);
  }
  if (tasks_enable_categories !== undefined) {
    await setSetting(db, "tasks_enable_categories", flagToStorage(tasks_enable_categories, await getSetting(db, "tasks_enable_categories", clanId)), clanId);
  }
  if (lists_autodelete_enabled !== undefined) {
    await setSetting(db, "lists_autodelete_enabled", flagToStorage(lists_autodelete_enabled, await getSetting(db, "lists_autodelete_enabled", clanId)), clanId);
  }
  if (lists_autodelete_minutes !== undefined) {
    const minutes = Math.max(1, Math.floor(Number(lists_autodelete_minutes)));
    await setSetting(db, "lists_autodelete_minutes", Number.isFinite(minutes) ? String(minutes) : "60", clanId);
  }
  if (site_url !== undefined && !getConfig().siteUrl) {
    await setSetting(db, "site_url", site_url === "" || site_url == null ? null : String(site_url).trim(), clanId);
  }
  if (holiday_lookahead_days !== undefined) {
    const days = Math.floor(Number(holiday_lookahead_days));
    const clampDays = Number.isFinite(days)
      ? Math.min(3650, Math.max(1, days))
      : DEFAULT_HOLIDAY_LOOKAHEAD_DAYS;
    await setSetting(db, "holiday_lookahead_days", String(clampDays), clanId);
  }
  if (speech_rate !== undefined) {
    await setSetting(db, "speech_rate", String(clampSpeechRate(speech_rate)), clanId);
  }
}

// --- Module toggles ----------------------------------------------------------
export async function setModuleEnabled(db: DbClient, name: string, enabled: unknown, clanId = 1) {
  await db
    .update(modules)
    .set({ enabled: Boolean(enabled) })
    .where(and(eq(modules.clanId, clanId), eq(modules.name, name)))
    .run();
}

// --- Roles -------------------------------------------------------------------
export async function listRoles(db: DbClient, clanId = 1) {
  const rows = await db
    .select()
    .from(membersRoles)
    .where(eq(membersRoles.clanId, clanId))
    .orderBy(membersRoles.id)
    .all();
  const roles: RoleWire[] = [];
  for (const row of rows) {
    const r = await roleWithGrants(db, { id: row.id, name: row.name, modules: [] }, clanId);
    if (r) roles.push(r);
  }
  return roles;
}

export async function createRole(
  db: DbClient,
  name: string | undefined,
  modulesBody: unknown,
  clanId = 1
) {
  if (!name || !name.trim()) throw badRequest("name is required");
  await assertContentAllowed(db, clanId, name, "name");
  const clash = await db
    .select()
    .from(membersRoles)
    .where(and(eq(membersRoles.clanId, clanId), sql`name = ${name.trim()} COLLATE BINARY`))
    .get();
  if (clash) throw badRequest("A role with that name already exists");
  const inserted = await db
    .insert(membersRoles)
    .values({ clanId, name: name.trim() })
    .returning({ id: membersRoles.id, name: membersRoles.name })
    .get();
  for (const m of normalizeModules(modulesBody)) {
    await db
      .insert(roleModules)
      .values({
        clanId,
        roleId: inserted.id,
        name: m.name,
        enabled: m.enabled,
        caps: JSON.stringify(m.caps),
      })
      .run();
  }
  return roleWithGrants(
    db,
    { id: inserted.id, name: inserted.name, modules: [] },
    clanId
  ) as Promise<RoleWire>;
}

export async function updateRole(
  db: DbClient,
  id: number,
  body: { name?: string; modules?: unknown },
  clanId = 1
): Promise<RoleWire> {
  const role = await getRole(db, id, clanId);
  if (!role) throw notFound("Role not found");
  const { name, modules: modulesBody } = body;
  if (name !== undefined) {
    if (!name.trim()) throw badRequest("name is required");
    await assertContentAllowed(db, clanId, name, "name");
    const clash = await db
      .select()
      .from(membersRoles)
      .where(
        and(
          eq(membersRoles.clanId, clanId),
          sql`name = ${name.trim()} COLLATE BINARY`,
          sql`id != ${id}`
        )
      )
      .get();
    if (clash) throw badRequest("A role with that name already exists");
    await db
      .update(membersRoles)
      .set({ name: name.trim() })
      .where(and(eq(membersRoles.id, id), eq(membersRoles.clanId, clanId)))
      .run();
  }
  if (modulesBody !== undefined) {
    await db
      .delete(roleModules)
      .where(and(eq(roleModules.roleId, id), eq(roleModules.clanId, clanId)))
      .run();
    for (const m of normalizeModules(modulesBody)) {
      await db
        .insert(roleModules)
        .values({
          clanId,
          roleId: id,
          name: m.name,
          enabled: m.enabled,
          caps: JSON.stringify(m.caps),
        })
        .run();
    }
  }
  const updated = await getRole(db, id, clanId);
  return (await roleWithGrants(db, updated, clanId)) as RoleWire;
}

export async function deleteRole(db: DbClient, id: number, clanId = 1) {
  const role = await getRole(db, id, clanId);
  if (!role) throw notFound("Role not found");
  await db
    .delete(roleModules)
    .where(and(eq(roleModules.roleId, id), eq(roleModules.clanId, clanId)))
    .run();
  await db
    .delete(membersRoles)
    .where(and(eq(membersRoles.id, id), eq(membersRoles.clanId, clanId)))
    .run();
}

// --- Members -----------------------------------------------------------------
// The ORIGINAL handlers sent raw table rows (snake_case) to publicUser. Drizzle
// returns camelCase, so map back to the snake shape publicUser expects.
function snakeUser(u: typeof users.$inferSelect): AuthUserRow {
  return {
    id: u.id,
    name: u.name,
    photo_url: u.photoUrl,
    birthday: u.birthday,
    gender: u.gender,
    role_id: u.roleId,
    nav_scope: u.navScope,
    theme: u.theme,
    is_admin: u.isAdmin,
    is_kiosk: u.isKiosk,
    system_account: u.systemAccount,
    password_hash: u.passwordHash,
    email: u.email,
    login_enabled: u.loginEnabled,
    failed_attempts: u.failedAttempts,
    locked: u.locked,
    must_change_password: u.mustChangePassword,
  };
}

export async function listMembers(db: DbClient, clanId = 1) {
  const rows = await db
    .select()
    .from(users)
    .where(
      and(
        eq(users.clanId, clanId),
        eq(users.isKiosk, false),
        eq(users.systemAccount, false)
      )
    )
    .orderBy(users.id)
    .all();
  return rows.map((u) => publicUser(snakeUser(u)));
}

export interface MemberBody {
  name?: string;
  photo_url?: string | null;
  birthday?: string | null;
  gender?: string | null;
  role_id?: number | null;
  nav_scope?: string;
  theme?: string;
  is_admin?: boolean;
  is_kiosk?: boolean;
  system_account?: boolean;
  password?: string;
  email?: string | null;
  login_enabled?: boolean;
}

// Normalize + validate the login setup for a member being created or updated.
// When login is enabled an email is required, email sending must be configured,
// and an admin-typed password must pass the same policy members choose against.
// Returns the email column value (lowercased, or null).
async function loginEmailFor(
  db: DbClient,
  body: MemberBody,
  existingEmail: string | null,
  excludeUserId?: number
): Promise<string | null> {
  const enabled = !!body.login_enabled;
  const email =
    body.email === undefined
      ? normalizeEmail(existingEmail)
      : normalizeEmail(body.email);
  if (body.email !== undefined && String(body.email).trim() && !email) {
    throw badRequest("That doesn't look like a valid email address", { field: "email" });
  }
  if (enabled) {
    if (!email) throw badRequest("An email address is required to enable login");
    if (!(await emailConfigured(db))) {
      throw badRequest("Add a Resend API key in settings before enabling email login");
    }
  }
  if (email) {
    const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).get();
    if (existing && existing.id !== excludeUserId) {
      throw new HttpError(409, "That email is already registered to another member", {
        field: "email",
        code: "email_taken",
      });
    }
  }
  if (body.password !== undefined) {
    const err = validateNewPassword(body.password);
    if (err) throw badRequest(err);
  }
  return enabled ? email : email ?? null;
}

async function insertMember(
  db: DbClient,
  body: MemberBody,
  opts: { mustChangePassword?: boolean } = {},
  clanId = 1
) {
  const { name, password } = body;
  if (!name || !name.trim()) throw badRequest("name is required");
  await assertContentAllowed(db, clanId, name, "name");
  const email = await loginEmailFor(db, body, null);
  if (body.role_id) {
    const role = await getRole(db, Number(body.role_id), clanId);
    if (!role) throw badRequest("Role not found");
  }
  return db
    .insert(users)
    .values({
      clanId,
      name: name.trim(),
      photoUrl: body.photo_url || null,
      birthday: body.birthday || null,
      gender: body.gender || null,
      roleId: body.role_id ? Number(body.role_id) : null,
      navScope: body.nav_scope || "all",
      theme: normalizeTheme(body.theme),
      isAdmin: !!body.is_admin,
      isKiosk: false,
      systemAccount: false,
      passwordHash: password ? hashPassword(password) : null,
      email,
      loginEnabled: !!body.login_enabled,
      mustChangePassword:
        opts.mustChangePassword ?? (!!body.login_enabled && !password),
    })
    .returning()
    .get();
}

export async function createMember(db: DbClient, body: MemberBody, clanId = 1) {
  const { password } = body;
  const issueTemp = !!body.login_enabled && !password;
  const tempPassword = issueTemp ? generateTemporaryPassword() : null;
  const row = await insertMember(
    db,
    { ...body, password: password ?? tempPassword ?? undefined },
    { mustChangePassword: issueTemp },
    clanId
  );
  if (body.login_enabled && row.email) {
    if (tempPassword) {
      await sendWelcomeEmail(db, row.email);
      await sendTemporaryPasswordEmail(db, row.email, tempPassword, "welcome");
    } else {
      await sendWelcomeEmail(db, row.email);
    }
  }
  return publicUser(snakeUser(row));
}

export async function updateMember(db: DbClient, id: number, body: MemberBody, clanId = 1, actorUserId?: number) {
  const where = and(eq(users.id, id), eq(users.clanId, clanId));
  const existing = await db.select().from(users).where(where).get();
  if (!existing) throw notFound("Not found");
  const { name, photo_url, birthday, gender, role_id, nav_scope, theme, is_admin, password, login_enabled } = body;
  if (name !== undefined) await assertContentAllowed(db, clanId, name, "name");
  const owner = await getClanOwner(db, clanId);
  if (existing.isAdmin && body.is_admin === false) {
    await assertAnotherAdminRemains(db, clanId, id);
  }
  if (owner?.id === id) {
    if (body.is_admin === false) throw badRequest("Transfer ownership before removing admin rights");
    if (body.login_enabled === false) {
      throw badRequest("Transfer ownership before disabling the owner's login");
    }
  }
  if (body.role_id) {
    const role = await getRole(db, Number(body.role_id), clanId);
    if (!role) throw badRequest("Role not found");
  }
  const nextRoleId = role_id !== undefined ? (role_id ? Number(role_id) : null) : existing.roleId;
  const nextIsAdmin = is_admin !== undefined ? !!is_admin : existing.isAdmin;

  const email = await loginEmailFor(db, body, existing.email, id);
  if (email && email !== existing.email) await syncClanOwnerEmail(db, clanId, id, email);
  const enablingLogin = login_enabled !== undefined ? !!login_enabled : !!existing.loginEnabled;
  const justEnabled = enablingLogin && !existing.loginEnabled;

  // Turn login on for a member with no password yet (e.g. a traditionally
  // password-less member): generate a temporary password and mail it.
  const needsPassword = enablingLogin && !existing.passwordHash && !password;
  let tempPassword: string | null = null;
  if (password !== undefined || needsPassword) {
    const pw = password ?? generateTemporaryPassword();
    const bad = validateNewPassword(pw);
    if (bad) throw badRequest(bad);
    await db
      .update(users)
      .set({ passwordHash: hashPassword(pw), mustChangePassword: needsPassword })
      .where(where)
      .run();
    if (needsPassword) tempPassword = pw;
  }

  await db
    .update(users)
    .set({
      name: name ?? existing.name,
      photoUrl: photo_url !== undefined ? photo_url : existing.photoUrl,
      birthday: birthday !== undefined ? birthday : existing.birthday,
      gender: gender !== undefined ? gender : existing.gender,
      roleId: nextRoleId,
      navScope: nav_scope !== undefined ? nav_scope : existing.navScope,
      theme: theme !== undefined ? normalizeTheme(theme) : existing.theme,
      isAdmin: nextIsAdmin,
      isKiosk: existing.isKiosk,
      systemAccount: existing.systemAccount,
      email,
      loginEnabled: login_enabled !== undefined ? !!login_enabled : existing.loginEnabled,
    })
    .where(where)
    .run();

  // When login is newly enabled, welcome the member by email exactly like
  // createMember. A freshly generated temporary password travels separately;
  // members who already had a password just get the welcome note.
  if (justEnabled && email) {
    if (tempPassword) {
      await sendWelcomeEmail(db, email);
      await sendTemporaryPasswordEmail(db, email, tempPassword, "welcome");
    } else {
      await sendWelcomeEmail(db, email);
    }
  }

  const updated = await db.select().from(users).where(where).get();
  if (!updated) throw notFound("Not found");

  if (
    actorUserId &&
    (updated.roleId !== existing.roleId || updated.isAdmin !== existing.isAdmin)
  ) {
    await db.insert(auditEntries).values({
      clanId,
      actorType: "member",
      actorId: actorUserId,
      action: "clan.member.role_change",
      targetType: "member",
      targetId: updated.id,
      oldValues: JSON.stringify({ roleId: existing.roleId, isAdmin: existing.isAdmin }),
      newValues: JSON.stringify({ roleId: updated.roleId, isAdmin: updated.isAdmin }),
    }).run();
  }

  return publicUser(snakeUser(updated));
}

// Admin action: clear lockout state so the member can sign in again.
export async function unlockMember(db: DbClient, id: number, clanId = 1) {
  const where = and(eq(users.id, id), eq(users.clanId, clanId));
  const existing = await db.select().from(users).where(where).get();
  if (!existing) throw notFound("Not found");
  await db
    .update(users)
    .set({ locked: false, failedAttempts: 0 })
    .where(where)
    .run();
  return publicUser(snakeUser({ ...existing, locked: false, failedAttempts: 0 }));
}

// Admin action: issue a fresh random temporary password, mail it, and force a
// change on the member's next sign-in (also clears any lockout).
export async function resetMemberPassword(db: DbClient, id: number, clanId = 1) {
  const where = and(eq(users.id, id), eq(users.clanId, clanId));
  const existing = await db.select().from(users).where(where).get();
  if (!existing) throw notFound("Not found");
  if (!existing.email) throw badRequest("This member has no email address to send a password to");
  const password = generateTemporaryPassword();
  await sendTemporaryPasswordEmail(db, existing.email, password, "reset");
  await resetPassword(db, id, password, true, clanId);
  return publicUser(
    snakeUser({
      ...existing,
      passwordHash: hashPassword(password),
      mustChangePassword: true,
      locked: false,
      failedAttempts: 0,
    })
  );
}

export async function deleteMember(db: DbClient, id: number, clanId = 1) {
  await memberExists(db, id, clanId);
  const member = await db.select().from(users).where(and(eq(users.id, id), eq(users.clanId, clanId))).get();
  if (!member) throw notFound("Not found");
  const owner = await getClanOwner(db, clanId);
  if (owner?.id === id) throw badRequest("Transfer ownership before deleting the owner");
  if (member.isAdmin) await assertAnotherAdminRemains(db, clanId, id);
  await db
    .delete(taskAssignees)
    .where(and(eq(taskAssignees.clanId, clanId), eq(taskAssignees.userId, id)))
    .run();
  await db
    .delete(userModules)
    .where(and(eq(userModules.clanId, clanId), eq(userModules.userId, id)))
    .run();
  await db.delete(users).where(and(eq(users.id, id), eq(users.clanId, clanId))).run();
}

// --- Per-member module access -------------------------------------------------
export async function getMemberModules(db: DbClient, userId: number, clanId = 1) {
  await memberExists(db, userId, clanId);
  const rows = await db
    .select({ name: userModules.name, enabled: userModules.enabled })
    .from(userModules)
    .where(and(eq(userModules.clanId, clanId), eq(userModules.userId, userId)))
    .all();
  return { overrides: Object.fromEntries(rows.map((o) => [o.name, !!o.enabled])) };
}

// enabled=false disables for this member, true enables, null clears the override.
export async function setMemberModules(
  db: DbClient,
  userId: number,
  moduleName: string,
  enabled: unknown,
  clanId = 1
) {
  await setMemberModule(db, userId, moduleName, enabled === undefined ? null : enabled, clanId);
}

export async function memberExists(db: DbClient, id: number, clanId = 1) {
  const row = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, id), eq(users.clanId, clanId)))
    .get();
  if (!row) throw notFound("Not found");
  return row;
}