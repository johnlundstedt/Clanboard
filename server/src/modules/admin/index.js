import { Hono } from "hono";
import { notify, notifyUsers, notifyModules, notifyDashboard } from "../../web/events.js";
import { getContainerDb } from "../../core/container-db.js";
import { listModulesStatus } from "../registry.js";
import { parsePhotoDataUrl, photoKey } from "../../core/storage.js";
import { storage } from "../../web/storage.js";
import { getDb, getScope, numParam, readJson, respond } from "../../web/helpers.js";
import { getClanById, setClanName } from "../../core/clans.js";
import * as core from "../../core/admin.js";
import * as holidays from "../../core/holidays.js";
import { exportClanDataForAdmin } from "../../core/clan-data.js";
import { listClanAuditEntries } from "../../core/audit.js";
import * as kiosk from "../../core/kiosk-devices.js";

async function migrate() {
  try {
    // Databases seeded before the singular rename still carry the plural name;
    // renaming in place keeps every member's role assignment. A fresh database
    // gets "Parent" straight from the seed, and both calls are no-ops after that.
    await core.renameRole(getContainerDb(), "Parents", "Parent");
    await core.seedDefaultRoles(getContainerDb());
  } catch (err) {
    console.error("[admin] role migration failed:", err);
  }
}

const app = new Hono();

// --- Clan identity -----------------------------------------------------------
app.get("/clan", (c) =>
  respond(c, async () => {
    const clan = await getClanById(getDb(c), getScope(c).clanId);
    if (!clan) throw Object.assign(new Error("Clan not found"), { status: 404 });
    return { id: clan.id, slug: clan.slug, name: clan.name };
  })
);

app.patch("/clan", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    if (body.slug !== undefined) {
      throw Object.assign(new Error("Clan slug cannot be changed"), { status: 400 });
    }
    await setClanName(getDb(c), getScope(c).clanId, body.name);
    return { ok: true };
  })
);

app.get("/export", (c) =>
  respond(c, () => {
    const scope = getScope(c);
    return exportClanDataForAdmin(getDb(c), scope.clanId, scope.user.id);
  })
);

app.get("/audit", (c) =>
  respond(c, () => {
    const scope = getScope(c);
    const q = c.req.query();
    return listClanAuditEntries(getDb(c), scope.clanId, {
      query: q.query,
      action: q.action,
      actorType: q.actor_type,
      from: q.from,
      to: q.to,
      limit: q.limit ? Number(q.limit) : undefined,
    });
  })
);

// --- Photos ------------------------------------------------------------------
// Upload a member photo. Accepts a base64 data URL in JSON; bytes go through
// the storage adapter (fs on the container, R2 on Cloudflare).
app.post("/photos", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const photo = parsePhotoDataUrl(body.data);
    const key = photoKey(getScope(c).clanId, body.name, photo.ext);
    await storage().put(key, photo.bytes, photo.mime);
    return { photo_url: `/uploads/${key}` };
  }, { status: 201 })
);

// --- Module toggles ----------------------------------------------------------
app.get("/modules", (c) =>
  respond(c, () => listModulesStatus(getScope(c).clanId))
);

app.patch("/modules/:name", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    await core.setModuleEnabled(getDb(c), c.req.param("name"), body.enabled, getScope(c).clanId);
    notifyModules(getScope(c).clanId);
    return { ok: true };
  })
);

// --- Household settings ------------------------------------------------------
app.get("/settings", (c) => respond(c, () => core.getAdminSettings(getDb(c), getScope(c).clanId)));

app.post("/settings", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    await core.updateAdminSettings(getDb(c), body, getScope(c).clanId);
    notifyUsers(getScope(c).clanId);
    notifyDashboard(getScope(c).clanId);
    return { ok: true };
  })
);

// --- Holidays -----------------------------------------------------------------
app.get("/holidays", (c) => respond(c, () => holidays.listHolidays(getDb(c), getScope(c).clanId)));

app.post("/holidays", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const holiday = await holidays.createHoliday(getDb(c), body, getScope(c).clanId);
    notifyDashboard(getScope(c).clanId);
    return holiday;
  }, { status: 201 })
);

app.patch("/holidays/:id", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const holiday = await holidays.updateHoliday(getDb(c), numParam(c, "id"), body, getScope(c).clanId);
    notifyDashboard(getScope(c).clanId);
    return holiday;
  })
);

app.delete("/holidays/:id", (c) =>
  respond(c, async () => {
    await holidays.deleteHoliday(getDb(c), numParam(c, "id"), getScope(c).clanId);
    notifyDashboard(getScope(c).clanId);
    return null;
  }, { status: 204 })
);

// --- Roles -------------------------------------------------------------------
app.get("/role-capabilities", (c) => {
  return c.json(core.roleCapabilities());
});

app.get("/roles", (c) => respond(c, () => core.listRoles(getDb(c), getScope(c).clanId)));

app.get("/roles/:id", (c) =>
  respond(c, async () => {
    const role = await core.getRole(getDb(c), numParam(c, "id"), getScope(c).clanId);
    if (!role) throw Object.assign(new Error("Role not found"), { status: 404 });
    return core.roleWithGrants(getDb(c), role, getScope(c).clanId);
  })
);

app.post("/roles", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const role = await core.createRole(getDb(c), body?.name, body?.modules, getScope(c).clanId);
    notifyUsers(getScope(c).clanId);
    notifyModules(getScope(c).clanId);
    return role;
  }, { status: 201 })
);

app.patch("/roles/:id", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const role = await core.updateRole(getDb(c), numParam(c, "id"), body, getScope(c).clanId);
    notifyUsers(getScope(c).clanId);
    notifyModules(getScope(c).clanId);
    return role;
  })
);

app.delete("/roles/:id", (c) =>
  respond(c, async () => {
    await core.deleteRole(getDb(c), numParam(c, "id"), getScope(c).clanId);
    notifyUsers(getScope(c).clanId);
    notifyModules(getScope(c).clanId);
    return null;
  }, { status: 204 })
);

// --- Members -----------------------------------------------------------------
app.get("/members", (c) => respond(c, () => core.listMembers(getDb(c), getScope(c).clanId)));

app.post("/members", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const user = await core.createMember(getDb(c), body, getScope(c).clanId);
    notifyUsers(getScope(c).clanId);
    return user;
  }, { status: 201 })
);

app.patch("/members/:id", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const scope = getScope(c);
    const user = await core.updateMember(getDb(c), numParam(c, "id"), body, scope.clanId, scope.user.id);
    notifyUsers(getScope(c).clanId);
    return user;
  })
);

// Clear a locked account so the member can sign in again.
app.post("/members/:id/unlock", (c) =>
  respond(c, async () => {
    const user = await core.unlockMember(getDb(c), numParam(c, "id"), getScope(c).clanId);
    notifyUsers(getScope(c).clanId);
    return user;
  })
);

// Issue a fresh temporary password, mail it, and force a change on sign-in.
app.post("/members/:id/reset-password", (c) =>
  respond(c, async () => {
    const user = await core.resetMemberPassword(getDb(c), numParam(c, "id"), getScope(c).clanId);
    notifyUsers(getScope(c).clanId);
    return user;
  })
);

// --- Per-member module access -------------------------------------------------
app.get("/members/:id/modules", (c) =>
  respond(c, async () => {
    await core.memberExists(getDb(c), numParam(c, "id"), getScope(c).clanId);
    return core.getMemberModules(getDb(c), numParam(c, "id"), getScope(c).clanId);
  })
);

// Body: { module, enabled } — enabled=false disables for this member, true
// enables, null clears the override (back to inheriting the global state).
app.patch("/members/:id/modules", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const { module, enabled } = body;
    await core.memberExists(getDb(c), numParam(c, "id"), getScope(c).clanId);
    if (!module) throw Object.assign(new Error("module is required"), { status: 400 });
    await core.setMemberModules(getDb(c), numParam(c, "id"), module, enabled, getScope(c).clanId);
    notifyModules(getScope(c).clanId);
    notifyUsers(getScope(c).clanId);
    return { ok: true };
  })
);

app.delete("/members/:id", (c) =>
  respond(c, async () => {
    await core.deleteMember(getDb(c), numParam(c, "id"), getScope(c).clanId);
    notifyUsers(getScope(c).clanId);
    return null;
  }, { status: 204 })
);

// --- Wall displays -----------------------------------------------------------
function notifyDevices(clanId) {
  notify("kiosk_devices", {}, clanId);
  notifyUsers(clanId);
  notifyDashboard(clanId);
}

app.get("/devices", (c) =>
  respond(c, async () => kiosk.listKioskDevices(getDb(c), getScope(c).clanId))
);

app.post("/devices", (c) =>
  respond(
    c,
    async () => {
      const scope = getScope(c);
      const body = await readJson(c);
      const result = await kiosk.createKioskDevice(getDb(c), body, scope.clanId, scope.user.id);
      notifyDevices(scope.clanId);
      return result;
    },
    { status: 201 }
  )
);

app.patch("/devices/:id", (c) =>
  respond(c, async () => {
    const scope = getScope(c);
    const body = await readJson(c);
    const device = await kiosk.renameKioskDevice(
      getDb(c),
      numParam(c, "id"),
      body.label,
      scope.clanId,
      scope.user.id
    );
    notifyDevices(scope.clanId);
    return device;
  })
);

app.post("/devices/:id/regenerate", (c) =>
  respond(c, async () => {
    const scope = getScope(c);
    const result = await kiosk.regenerateKioskDevice(
      getDb(c),
      numParam(c, "id"),
      scope.clanId,
      scope.user.id
    );
    notifyDevices(scope.clanId);
    return result;
  })
);

app.post("/devices/:id/revoke", (c) =>
  respond(c, async () => {
    const scope = getScope(c);
    const device = await kiosk.revokeKioskDevice(
      getDb(c),
      numParam(c, "id"),
      scope.clanId,
      scope.user.id
    );
    notifyDevices(scope.clanId);
    return device;
  })
);

export default {
  name: "admin",
  navLabel: "Admin",
  migrate,
  app,
};