import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import * as core from "../../core/auth.js";
import * as email from "../../core/email.js";
import { security } from "../../web/security.js";
import { getConfig } from "../../core/config.js";
import { storage } from "../../web/storage.js";
import { parsePhotoDataUrl, photoKey } from "../../core/storage.js";
import { currentImpersonationPayload, getDb, readJson, respond } from "../../web/helpers.js";
import { assertSlugAvailable, getClanById, resolveClanBySlug } from "../../core/clans.js";
import { assertClanEnabled } from "../../core/clan-status.js";
import { checkRateLimit, validateCaptcha } from "../../core/abuse.js";
import {
  assertBillingAdmin,
  createBillingPortalSession,
  createCheckoutSession,
  getBillingSummary,
} from "../../core/billing.js";
import { acceptInvite, createInvite } from "../../core/invites.js";
import {
  getClanOwner,
  listTransferTargets,
  transferClanOwnership,
} from "../../core/ownership.js";
import { issueVerification, signupClan, verifyEmail } from "../../core/signup.js";
import { consumePairingCredential } from "../../core/kiosk-devices.js";
import { processStripeEvent, verifyStripeSignature } from "../../core/webhook.js";
import { users } from "../../schema.js";

async function migrate(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      data TEXT,
      expires_at INTEGER
    );
  `);
}

function clientIp(c) {
  return (
    c.req.header("cf-connecting-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    c.req.header("x-real-ip") ||
    "unknown"
  );
}

// Re-exported for places that build user objects from raw rows (index.js).
export const hashPassword = core.hashPassword;
export const publicUser = core.publicUser;

async function activeScope(c) {
  const scope = await security().scope(c);
  if (!scope) throw Object.assign(new Error("Not authenticated"), { status: 401 });
  await assertClanEnabled(scope.db, scope.clanId);
  return scope;
}

const app = new Hono();

// Current authenticated user (or 401)
app.get("/me", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    return core.getMePayload(
      scope.db,
      scope.user,
      scope.clanId,
      currentImpersonationPayload(c)
    );
  })
);

// Public validation used by signup/admin screens; the server, not the client,
// owns the canonical slug rules and uniqueness check.
app.post("/validate-slug", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const slug = await assertSlugAvailable(getDb(c), body.slug);
    return { slug };
  })
);

app.post("/signup", (c) =>
  respond(c, async () => {
    const db = getDb(c);
    const body = await readJson(c);
    const ip = clientIp(c);
    checkRateLimit({ action: "signup", key: ip });
    await validateCaptcha({ token: body.captcha_token, remoteIp: ip });
    const result = await signupClan(db, body);
    const verification = await issueVerification(db, result.billing.email);
    await email.sendVerificationEmail(db, result.billing.email, verification.token);
    await security().setSession(c, result.admin.id, result.clan.id);
    return { ok: true, ...result };
  })
);

app.post("/signup/resend", (c) =>
  respond(c, async () => {
    const db = getDb(c);
    const body = await readJson(c);
    const ip = clientIp(c);
    const emailKey = String(body.email ?? body.billing_email ?? "");
    checkRateLimit({ action: "verification", key: `${ip}:${emailKey}` });
    await validateCaptcha({ token: body.captcha_token, remoteIp: ip });
    const verification = await issueVerification(db, emailKey);
    await email.sendVerificationEmail(db, verification.email, verification.token);
    return { ok: true };
  })
);

app.post("/signup/verify", (c) =>
  respond(c, async () => {
    const db = getDb(c);
    const body = await readJson(c);
    checkRateLimit({ action: "verification", key: clientIp(c) });
    const result = await verifyEmail(db, body.token);
    const admin = await db
      .select()
      .from(users)
      .where(and(eq(users.clanId, result.clanId), eq(users.email, result.email)))
      .get();
    if (admin) await security().setSession(c, admin.id, result.clanId);
    return { ok: true, ...result };
  })
);

app.post("/invites", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    const invite = await createInvite(scope.db, scope.clanId, scope.user.id, await readJson(c));
    const clan = await getClanById(scope.db, scope.clanId);
    if (clan && (await email.emailConfigured(scope.db))) {
      await email.sendInviteEmail(scope.db, invite.email, clan.name, clan.slug, invite.token);
    }
    const base = (await email.siteUrl(scope.db)).replace(/\/$/, "");
    return {
      ok: true,
      invite: {
        id: invite.id,
        email: invite.email,
        role: invite.role,
        expires_at: invite.expiresAt,
        token: invite.token,
        url: `${base}/c/${clan?.slug}/invite?token=${encodeURIComponent(invite.token)}`,
      },
    };
  })
);

app.post("/invites/accept", (c) =>
  respond(c, async () => {
    const db = getDb(c);
    checkRateLimit({ action: "signup", key: clientIp(c) });
    const result = await acceptInvite(db, await readJson(c));
    await security().setSession(c, result.user.id, result.clan.id);
    return { ok: true, ...result };
  })
);

app.get("/billing/summary", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    await assertBillingAdmin(scope.db, scope.clanId, scope.user.id);
    const [summary, owner, transferTargets] = await Promise.all([
      getBillingSummary(scope.db, scope.clanId),
      getClanOwner(scope.db, scope.clanId),
      listTransferTargets(scope.db, scope.clanId, scope.user.id),
    ]);
    return { ...summary, owner, transfer_targets: transferTargets };
  })
);

app.post("/billing/transfer-owner", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    await assertBillingAdmin(scope.db, scope.clanId, scope.user.id);
    const body = await readJson(c);
    const targetId = Number(body.user_id ?? body.userId);
    if (!Number.isInteger(targetId) || targetId <= 0) {
      throw Object.assign(new Error("Invalid transfer target"), { status: 400 });
    }
    return transferClanOwnership(scope.db, scope.clanId, targetId, {
      actorUserId: scope.user.id,
      reason: body.reason,
    });
  })
);

app.post("/billing/checkout", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    await assertBillingAdmin(scope.db, scope.clanId, scope.user.id);
    const body = await readJson(c);
    const clan = await getClanById(scope.db, scope.clanId);
    const base = (await email.siteUrl(scope.db)).replace(/\/$/, "");
    const slug = clan?.slug || "default";
    return {
      ok: true,
      ...(await createCheckoutSession(scope.db, scope.clanId, {
        plan: body.plan,
        successUrl: `${base}/c/${slug}/billing/success`,
        cancelUrl: `${base}/c/${slug}/billing`,
      })),
    };
  })
);

app.post("/billing/portal", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    await assertBillingAdmin(scope.db, scope.clanId, scope.user.id);
    const clan = await getClanById(scope.db, scope.clanId);
    const base = (await email.siteUrl(scope.db)).replace(/\/$/, "");
    const slug = clan?.slug || "default";
    return {
      ok: true,
      ...(await createBillingPortalSession(scope.db, scope.clanId, {
        returnUrl: `${base}/c/${slug}/billing`,
      })),
    };
  })
);

app.post("/billing/webhook", async (c) => {
  const secret = getConfig().stripe.webhookSecret;
  if (!secret) return c.json({ error: "Stripe webhook is not configured" }, 400);

  const payload = await c.req.text();
  const signature = c.req.header("stripe-signature") || "";
  if (!(await verifyStripeSignature(signature, payload, secret))) {
    return c.json({ error: "Invalid Stripe signature" }, 400);
  }

  let event;
  try {
    event = JSON.parse(payload);
  } catch {
    return c.json({ error: "Invalid JSON payload" }, 400);
  }
  if (!event || typeof event.id !== "string" || typeof event.type !== "string") {
    return c.json({ error: "Invalid Stripe event" }, 400);
  }

  const result = await processStripeEvent(getDb(c), event);
  return c.json({ received: true, ...result });
});

app.post("/login", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const db = getDb(c);
    let clanId;
    if (body.slug !== undefined) {
      const clan = await resolveClanBySlug(db, body.slug);
      if (!clan) throw Object.assign(new Error("Clan not found"), { status: 404 });
      clanId = clan.id;
    }
    const user = await core.verifyCredentials(db, body.name, body.password, clanId);
    await assertClanEnabled(db, user.clan_id ?? 1);
    await security().setSession(c, user.id, user.clan_id ?? 1);
    return core.publicUser(user);
  })
);

app.post("/kiosk/pair", (c) =>
  respond(c, async () => {
    checkRateLimit({ action: "kiosk-pair", key: clientIp(c) });
    const db = getDb(c);
    const body = await readJson(c);
    const paired = await consumePairingCredential(db, body.token || body.code, body.slug);
    if (!paired) {
      throw Object.assign(new Error("Invalid or expired pairing credential"), { status: 400 });
    }
    await security().setKioskSession(c, paired.userId, paired.clanId, paired.deviceId);
    return { ok: true };
  })
);

app.post("/logout", (c) => {
  security().clearSession(c);
  return c.json({ ok: true });
});

// --- Self-service profile ----------------------------------------------------
// The header's avatar menu lets a signed-in member change their own photo and
// theme. This is the only non-admin write path onto a user row, so it accepts
// exactly two fields (see core.updateOwnProfile) — role, admin flag and login
// settings stay admin-only, whatever the request body claims.
app.patch("/profile", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    const body = await readJson(c);
    await core.updateOwnProfile(scope.db, scope.user.id, body, scope.clanId);
    // Return the full payload so the client refreshes name/modules/caps in the
    // same round trip instead of re-fetching /me.
    return core.getMePayload(
      scope.db,
      scope.user,
      scope.clanId,
      currentImpersonationPayload(c)
    );
  })
);

// Upload the signed-in member's own photo. Mirrors the admin photo route, which
// is admin-guarded and so unreachable from here.
app.post("/profile/photo", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    const body = await readJson(c);
    const photo = parsePhotoDataUrl(body.data);
    const key = photoKey(scope.clanId, scope.user.name, photo.ext);
    await storage().put(key, photo.bytes, photo.mime);
    return { photo_url: `/uploads/${key}` };
  }, { status: 201 })
);

// Ask by name + email for a password reset. Emails a fresh temporary password;
// answers uniformly so nobody can enumerate accounts. A confirmed match also
// clears lockout state (the request proves the owner controls the mailbox).
app.post("/forgot-password", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const db = getDb(c);
    let clanId;
    if (body.slug !== undefined) {
      const clan = await resolveClanBySlug(db, body.slug);
      if (!clan) throw Object.assign(new Error("Clan not found"), { status: 404 });
      clanId = clan.id;
    }
    const match = await core.findLoginUser(
      db,
      String(body.name ?? ""),
      String(body.email ?? ""),
      clanId
    );
    if (match) {
      await assertClanEnabled(db, match.clan_id);
      try {
        const password = core.generateTemporaryPassword();
        await core.resetPassword(getDb(c), match.id, password);
        await email.sendTemporaryPasswordEmail(getDb(c), match.email, password, "reset");
      } catch (err) {
        // Swallow delivery failures: the response must not reveal whether an
        // account matched, and a misconfigured sender shouldn't break the flow.
        console.error("[auth] forgot-password email failed:", err);
      }
    }
    return { ok: true };
  })
);

// Set a new password for the signed-in user (forced first-login change). The
// original password must be verified, and the new one must pass the policy.
app.post("/set-password", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    const user = scope.user;
    const body = await readJson(c);
    if (!core.verifyPassword(body.current_password, user.password_hash)) {
      throw Object.assign(new Error("Current password is incorrect"), { status: 400 });
    }
    const policyError = core.validateNewPassword(body.new_password);
    if (policyError) throw Object.assign(new Error(policyError), { status: 400 });
    await core.resetPassword(getDb(c), user.id, body.new_password, false, scope.clanId);
    return { ok: true };
  })
);

export default {
  name: "auth",
  navLabel: null,
  migrate,
  app,
  hashPassword,
  publicUser,
};