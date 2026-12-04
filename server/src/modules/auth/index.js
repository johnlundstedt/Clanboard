import { Hono } from "hono";
import { absoluteAppUrl, appUrl } from "../../core/app-paths.js";
import * as core from "../../core/auth.js";
import * as email from "../../core/email.js";
import { security } from "../../web/security.js";
import { getConfig } from "../../core/config.js";
import { storage } from "../../web/storage.js";
import { parsePhotoDataUrl, photoKey } from "../../core/storage.js";
import {
  currentImpersonationPayload,
  getDb,
  readJson,
  respond,
  toAuthRow,
} from "../../web/helpers.js";
import { getClanById } from "../../core/clans.js";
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
import { signupClan, socialSignupClan } from "../../core/signup.js";
import { consumePairingCredential } from "../../core/kiosk-devices.js";
import { processStripeEvent, verifyStripeSignature } from "../../core/webhook.js";
import {
  configuredSocialProviders,
  getSocialProvider,
  verifyProviderIdentity,
} from "../../core/social-providers.js";
import {
  activateSocialSignIn,
  resolveSocialIdentity,
  socialSessionData,
} from "../../core/social-auth.js";
import {
  findLinkedIdentityByProvider,
  linkSocialIdentity,
  remainingSignInMethods,
  unlinkSocialIdentity,
} from "../../core/social-links.js";
import { findIdentityById } from "../../core/social-identities.js";
import {
  clearSocialCookie,
  readSocialCookie,
  setSocialCookie,
} from "../../web/social-cookies.js";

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

const consumedSocialStates = new Map();

function consumeSocialState(state) {
  const now = Date.now();
  for (const [key, expiresAt] of consumedSocialStates) {
    if (expiresAt <= now) consumedSocialStates.delete(key);
  }
  if (consumedSocialStates.has(state)) return false;
  consumedSocialStates.set(state, now + 10 * 60 * 1000);
  return true;
}

function socialSecret() {
  return getConfig().session.secret;
}

function cookieSecure(c) {
  return (
    c.req.header("x-forwarded-proto") === "https" || new URL(c.req.url).protocol === "https:"
  );
}

function socialProviderId(value) {
  return value === "google" || value === "microsoft" ? value : null;
}

function base64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function randomToken(size = 32) {
  const bytes = new Uint8Array(size);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

async function pkceChallenge(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

function socialError(c, code, status = 400) {
  return c.json({ error: "Social sign-in failed", code }, status);
}

function socialErrorFrom(c, err) {
  const status = err instanceof Error && typeof err.status === "number" ? err.status : 500;
  const code = err instanceof Error && typeof err.code === "string" ? err.code : "provider_error";
  return socialError(c, code, status);
}

async function exchangeSocialCode(provider, code, codeVerifier) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: provider.callbackUrl,
    client_id: provider.clientId,
    client_secret: provider.clientSecret,
    code_verifier: codeVerifier,
  });
  const response = await fetch(provider.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) throw Object.assign(new Error("Provider token exchange failed"), { status: 401 });
  const payload = await response.json();
  if (!payload || typeof payload.id_token !== "string") {
    throw Object.assign(new Error("Provider did not return an ID token"), { status: 401 });
  }
  return payload.id_token;
}

async function socialActor(c) {
  const scope = await security().scope(c);
  if (!scope) throw Object.assign(new Error("Not authenticated"), { status: 401 });
  if (currentImpersonationPayload(c)) {
    throw Object.assign(new Error("Social linking is unavailable while impersonating"), {
      status: 403,
    });
  }
  return { id: scope.user.id, clanId: scope.clanId };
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

app.post("/signup", (c) =>
  respond(c, async () => {
    const db = getDb(c);
    const body = await readJson(c);
    const ip = clientIp(c);
    checkRateLimit({ action: "signup", key: ip });
    await validateCaptcha({ token: body.captcha_token, remoteIp: ip });
    if (!(await email.emailConfigured(db))) {
      throw Object.assign(
        new Error("Email sending is not configured. Add a RESEND_API_KEY secret in the deployment config."),
        { status: 400 }
      );
    }
    const result = await signupClan(db, body);
    const { temporaryPassword, ...safeResult } = result;
    await email.sendWelcomeEmail(db, result.billing.email);
    await email.sendTemporaryPasswordEmail(db, result.billing.email, temporaryPassword, "welcome");
    return { ok: true, ...safeResult };
  })
);

app.post("/invites", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    const invite = await createInvite(scope.db, scope.clanId, scope.user.id, await readJson(c));
    const clan = await getClanById(scope.db, scope.clanId);
    if (clan && (await email.emailConfigured(scope.db))) {
      await email.sendInviteEmail(scope.db, invite.email, clan.name, invite.token);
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
        url: absoluteAppUrl(base, `/invite?token=${encodeURIComponent(invite.token)}`),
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
    const base = (await email.siteUrl(scope.db)).replace(/\/$/, "");
    return {
      ok: true,
      ...(await createCheckoutSession(scope.db, scope.clanId, {
        plan: body.plan,
        successUrl: absoluteAppUrl(base, "/billing/success"),
        cancelUrl: absoluteAppUrl(base, "/billing"),
      })),
    };
  })
);

app.post("/billing/portal", (c) =>
  respond(c, async () => {
    const scope = await activeScope(c);
    await assertBillingAdmin(scope.db, scope.clanId, scope.user.id);
    const base = (await email.siteUrl(scope.db)).replace(/\/$/, "");
    return {
      ok: true,
      ...(await createBillingPortalSession(scope.db, scope.clanId, {
        returnUrl: absoluteAppUrl(base, "/billing"),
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
    const user = await core.verifyCredentials(db, body.email, body.password);
    await assertClanEnabled(db, user.clan_id ?? 1);
    await core.activateOwnerOnFirstLogin(db, user);
    await security().setSession(c, user.id, user.clan_id ?? 1);
    return core.publicUser(user);
  })
);

app.get("/social/providers", (c) =>
  c.json({
    providers: configuredSocialProviders().map((provider) => ({
      id: provider.id,
      label: provider.label,
    })),
  })
);

app.get("/social/:provider/start", async (c) => {
  try {
    const providerId = socialProviderId(c.req.param("provider"));
    if (!providerId) return socialError(c, "unsupported_provider");
    checkRateLimit({ action: "social-start", key: clientIp(c) });
    const provider = getSocialProvider(providerId);
    const intent = c.req.query("intent") === "link" ? "link" : "login";
    let actor = null;
    if (intent === "link") {
      actor = await socialActor(c);
    }
    const state = randomToken();
    const nonce = randomToken();
    const codeVerifier = randomToken();
    const codeChallenge = await pkceChallenge(codeVerifier);
    const authorizationUrl = new URL(provider.authorizationEndpoint);
    authorizationUrl.searchParams.set("client_id", provider.clientId);
    authorizationUrl.searchParams.set("redirect_uri", provider.callbackUrl);
    authorizationUrl.searchParams.set("response_type", "code");
    authorizationUrl.searchParams.set("scope", "openid email profile");
    authorizationUrl.searchParams.set("state", state);
    authorizationUrl.searchParams.set("nonce", nonce);
    authorizationUrl.searchParams.set("code_challenge", codeChallenge);
    authorizationUrl.searchParams.set("code_challenge_method", "S256");
    authorizationUrl.searchParams.set("prompt", "select_account");
    await setSocialCookie(
      c,
      socialSecret(),
      {
        purpose: intent,
        provider: providerId,
        state,
        nonce,
        codeVerifier,
        ...(actor ? { userId: actor.id, clanId: actor.clanId } : {}),
      },
      cookieSecure(c)
    );
    return c.redirect(authorizationUrl.toString(), 302);
  } catch (err) {
    return socialErrorFrom(c, err);
  }
});

app.get("/social/:provider/callback", async (c) => {
  try {
    const providerId = socialProviderId(c.req.param("provider"));
    if (!providerId) return socialError(c, "unsupported_provider");
    checkRateLimit({ action: "social-callback", key: clientIp(c) });
    if (c.req.query("error")) return socialError(c, "provider_denied");
    const code = c.req.query("code");
    const state = c.req.query("state");
    if (!code || !state) return socialError(c, "invalid_state");

    const authState =
      (await readSocialCookie(c, socialSecret(), "login")) ??
      (await readSocialCookie(c, socialSecret(), "link"));
    clearSocialCookie(c);
    if (!authState || authState.purpose === "pending-signup") {
      return socialError(c, "invalid_state");
    }
    if (authState.provider !== providerId || authState.state !== state) {
      return socialError(c, "invalid_state");
    }
    if (!consumeSocialState(state)) return socialError(c, "invalid_state");

    const provider = getSocialProvider(providerId);
    const idToken = await exchangeSocialCode(provider, code, authState.codeVerifier);
    const verified = await verifyProviderIdentity(providerId, idToken, authState.nonce);
    const db = getDb(c);
    let actor = null;
    if (authState.purpose === "link") {
      actor = await socialActor(c);
      if (authState.userId !== actor.id || authState.clanId !== actor.clanId) {
        return socialError(c, "invalid_state", 403);
      }
    }
    const resolution = await resolveSocialIdentity(db, verified, actor);
    if (resolution.outcome === "signed-in") {
      await assertClanEnabled(db, resolution.user.clan_id ?? 1);
      const active = await activateSocialSignIn(db, resolution.user);
      const session = socialSessionData(active);
      await security().setSession(c, session.userId, session.clanId);
      return c.redirect(appUrl("/"), 302);
    }
    if (resolution.outcome === "explicit-link") {
      await linkSocialIdentity(db, resolution.identity.id, actor);
      return c.redirect(appUrl("/profile?security=1&social_linked=1"), 302);
    }
    await setSocialCookie(
      c,
      socialSecret(),
      {
        purpose: "pending-signup",
        provider: providerId,
        identityId: resolution.identity.id,
        email: resolution.identity.email ?? verified.email,
        name: verified.name,
      },
      cookieSecure(c)
    );
    return c.redirect(appUrl("/social-signup"), 302);
  } catch (err) {
    return socialErrorFrom(c, err);
  }
});

app.get("/social/pending", (c) =>
  respond(c, async () => {
    const cookie = await readSocialCookie(c, socialSecret(), "pending-signup");
    if (!cookie) throw Object.assign(new Error("No pending social signup"), { status: 400 });
    const identity = await findIdentityById(getDb(c), cookie.identityId);
    if (!identity || identity.userId) {
      throw Object.assign(new Error("Social signup is no longer pending"), { status: 400 });
    }
    return {
      provider: identity.provider,
      email: identity.email ?? cookie.email,
      name: cookie.name ?? "",
    };
  })
);

app.post("/social/signup", (c) =>
  respond(c, async () => {
    const cookie = await readSocialCookie(c, socialSecret(), "pending-signup");
    clearSocialCookie(c);
    if (!cookie) throw Object.assign(new Error("Invalid social signup state"), { status: 400 });
    checkRateLimit({ action: "social-signup", key: clientIp(c) });
    const db = getDb(c);
    const identity = await findIdentityById(db, cookie.identityId);
    if (!identity || identity.userId) {
      throw Object.assign(new Error("Social signup is no longer pending"), { status: 400 });
    }
    const result = await socialSignupClan(db, await readJson(c), identity.id);
    const user = await security().userById(result.admin.id);
    if (!user) throw Object.assign(new Error("Social signup did not create an owner"), { status: 500 });
    const active = await activateSocialSignIn(db, user);
    const session = socialSessionData(active);
    await security().setSession(c, session.userId, session.clanId);
    return { ok: true, ...result };
  })
);

app.get("/social/security", (c) =>
  respond(c, async () => {
    const actor = await socialActor(c);
    return remainingSignInMethods(getDb(c), actor);
  })
);

app.post("/social/unlink", (c) =>
  respond(c, async () => {
    const actor = await socialActor(c);
    checkRateLimit({ action: "social-unlink", key: clientIp(c) });
    const db = getDb(c);
    const body = await readJson(c);
    const provider = socialProviderId(body.provider);
    if (!provider) throw Object.assign(new Error("Unsupported provider"), { status: 400 });
    const identity = await findLinkedIdentityByProvider(db, actor, provider);
    if (!identity) throw Object.assign(new Error("Provider is not linked"), { status: 404 });
    await unlinkSocialIdentity(db, identity.id, actor);
    return { ok: true, ...(await remainingSignInMethods(db, actor)) };
  })
);

app.post("/kiosk/pair", (c) =>
  respond(c, async () => {
    checkRateLimit({ action: "kiosk-pair", key: clientIp(c) });
    const db = getDb(c);
    const body = await readJson(c);
    const paired = await consumePairingCredential(db, body.token || body.code);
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
    const match = await core.findLoginUser(db, body.email);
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