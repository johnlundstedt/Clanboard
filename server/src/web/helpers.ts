import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Context, Next } from "hono";
import type { StatusCode, ContentfulStatusCode } from "hono/utils/http-status";
import { eq } from "drizzle-orm";
import type { DbClient } from "../core/db.js";
import { hasCap, type LoggedInUser } from "../core/caps.js";
import type { AuthUserRow } from "../core/auth.js";
import { instanceOperators, users } from "../schema.js";
import { getContainerDb } from "../core/container-db.js";
import {
  type ImpersonationPayload,
  type ImpersonationSessionData,
} from "../core/impersonation.js";
import { getOperatorById } from "../core/operators.js";
import { assertKioskDeviceSession } from "../core/kiosk-devices.js";
import { createScope, type RequestScope } from "../core/scope.js";
import {
  disabledMessage,
  getClanAccess,
  readOnlyMessage,
  type ClanAccess,
} from "../core/clan-status.js";
import {
  impersonationCookieName,
  operatorSessionCookieName,
  sessionCookieName,
  signImpersonationSession,
  signOperatorSession,
  signSession,
  verifyImpersonationSession,
  verifyOperatorSession,
  verifySession,
  type OperatorSessionData,
  type SessionData,
} from "./session.js";

// HTTP-facing request/response/middleware helpers shared by every module
// adapter. The core layer stays framework-agnostic; everything here is
// Hono-specific and portable to the Workers entry later.

// Map a Drizzle users row (camelCase keys) back to the snake_case AuthUserRow
// shape the auth core expects.
export function toAuthRow(r: Record<string, unknown> | undefined | null): AuthUserRow | null {
  if (!r) return null;
  return {
    id: r.id as number,
    clan_id: (r.clanId as number | null) ?? null,
    name: r.name as string,
    photo_url: (r.photoUrl as string) ?? null,
    birthday: (r.birthday as string) ?? null,
    gender: (r.gender as string) ?? null,
    role_id: (r.roleId as number | null) ?? null,
    nav_scope: (r.navScope as string) ?? "all",
    theme: (r.theme as string) ?? "system",
    is_admin: r.isAdmin as boolean | number,
    is_kiosk: r.isKiosk as boolean | number,
    system_account: r.systemAccount as boolean | number,
    password_hash: (r.passwordHash as string) ?? null,
    email: (r.email as string) ?? null,
    login_enabled: r.loginEnabled as boolean | number,
    failed_attempts: (r.failedAttempts as number) ?? 0,
    locked: r.locked as boolean | number,
    must_change_password: r.mustChangePassword as boolean | number,
  };
}

export interface Security {
  authenticated(c: Context, next: Next): Promise<Response | void>;
  requireAdmin(c: Context, next: Next): Promise<Response | void>;
  requireOperator(c: Context, next: Next): Promise<Response | void>;
  setSession(c: Context, userId: number, clanId: number): Promise<void>;
  setKioskSession(c: Context, userId: number, clanId: number, kioskDeviceId: number): Promise<void>;
  setOperatorSession(c: Context, operatorId: number): Promise<void>;
  setImpersonationSession(c: Context, data: ImpersonationSessionData): Promise<void>;
  clearSession(c: Context): void;
  clearImpersonationSession(c: Context): void;
  currentSession(c: Context): Promise<SessionData | null>;
  currentOperator(c: Context): Promise<{ id: number; username: string } | null>;
  currentImpersonation(c: Context): Promise<ImpersonationSessionData | null>;
  scope(c: Context): Promise<RequestScope | null>;
  scopeFromCookieHeader(cookieHeader: string | null): Promise<RequestScope | null>;
  userById(id: number): Promise<AuthUserRow | null>;
}

export function createSecurity(db: DbClient, secret: string, cookieSecure = false): Security {
  async function userById(id: number): Promise<AuthUserRow | null> {
    const row = await db.select().from(users).where(eq(users.id, id)).get();
    return toAuthRow(row as unknown as Record<string, unknown> | undefined);
  }

  function cookieSession(c: Context): Promise<SessionData | null> {
    const token = getCookie(c, sessionCookieName);
    if (!token) return Promise.resolve(null);
    return verifySession(secret, token);
  }

  async function currentOperator(c: Context): Promise<{ id: number; username: string } | null> {
    const token = getCookie(c, operatorSessionCookieName);
    if (!token) return null;
    const session: OperatorSessionData | null = await verifyOperatorSession(secret, token);
    if (!session) return null;
    const operator = await db
      .select({ id: instanceOperators.id, username: instanceOperators.username })
      .from(instanceOperators)
      .where(eq(instanceOperators.id, session.operatorId))
      .get();
    return operator ?? null;
  }

  async function currentImpersonation(c: Context): Promise<ImpersonationSessionData | null> {
    const token = getCookie(c, impersonationCookieName);
    if (!token) return null;
    return verifyImpersonationSession(secret, token);
  }

  function impersonationExpired(): Error & { status: number; impersonationExpired: boolean } {
    return Object.assign(new Error("Impersonation session expired"), {
      status: 401,
      impersonationExpired: true,
    });
  }

  function tokenFromCookieHeader(cookieHeader: string | null, name: string): string | null {
    if (!cookieHeader) return null;
    for (const part of cookieHeader.split(";")) {
      const [key, ...rest] = part.trim().split("=");
      if (key !== name) continue;
      const value = rest.join("=");
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
    return null;
  }

  async function scopedSession(session: SessionData): Promise<RequestScope | null> {
    const user = await userById(session.userId);
    const row = await db
      .select({ clanId: users.clanId })
      .from(users)
      .where(eq(users.id, session.userId))
      .get();
    if (!user || !row || Number(row.clanId) !== session.clanId) return null;
    const access = await getClanAccess(db, session.clanId);
    if (access.disabled) return null;
    return createScope(db, session.clanId, {
      ...user,
      id: session.userId,
      clanId: session.clanId,
    });
  }

  async function impersonationScope(
    c: Context
  ): Promise<{ scope: RequestScope; session: ImpersonationSessionData; operator: { id: number; username: string }; impersonation: ImpersonationPayload } | null> {
    const token = getCookie(c, impersonationCookieName);
    if (!token) return null;
    const session = await currentImpersonation(c);
    if (!session) throw impersonationExpired();
    const operator = await getOperatorById(db, session.operatorId);
    if (!operator) throw impersonationExpired();
    const user = await userById(session.userId);
    const row = await db
      .select({ clanId: users.clanId })
      .from(users)
      .where(eq(users.id, session.userId))
      .get();
    if (!user || !row || Number(row.clanId) !== session.clanId) throw impersonationExpired();
    const scope = await createScope(db, session.clanId, {
      ...user,
      id: session.userId,
      clanId: session.clanId,
    });
    return {
      scope,
      session,
      operator,
      impersonation: {
        active: true,
        read_only: true,
        session_id: session.id,
        operator_id: operator.id,
        operator_username: operator.username,
        clan_id: session.clanId,
        user_id: session.userId,
        expires_at: new Date(session.exp).toISOString(),
        message: `Operator support view by ${operator.username} (read-only)`,
      },
    };
  }

  async function sessionScope(c: Context): Promise<RequestScope | null> {
    const session = await cookieSession(c);
    if (!session) return null;
    const user = await userById(session.userId);
    const row = await db
      .select({ clanId: users.clanId })
      .from(users)
      .where(eq(users.id, session.userId))
      .get();
    if (!user || !row || Number(row.clanId) !== session.clanId) return null;
    return createScope(db, session.clanId, {
      ...user,
      id: session.userId,
      clanId: session.clanId,
    });
  }

  async function scopeFromCookieHeader(cookieHeader: string | null): Promise<RequestScope | null> {
    const impersonationToken = tokenFromCookieHeader(cookieHeader, impersonationCookieName);
    if (impersonationToken) {
      const session = await verifyImpersonationSession(secret, impersonationToken);
      if (!session) return null;
      const operator = await getOperatorById(db, session.operatorId);
      if (!operator) return null;
      return scopedSession({ userId: session.userId, clanId: session.clanId, exp: session.exp });
    }
    const token = tokenFromCookieHeader(cookieHeader, sessionCookieName);
    if (!token) return null;
    const session = await verifySession(secret, token);
    if (!session) return null;
    return scopedSession(session);
  }

  return {
    async authenticated(c, next): Promise<Response | void> {
      try {
        const support = await impersonationScope(c);
        const scope = support?.scope ?? (await sessionScope(c));
        if (scope) {
          const access = await getClanAccess(db, scope.clanId);
          if (access.disabled) return c.json({ error: disabledMessage() }, 403);
          if (!support) {
            const session = await cookieSession(c);
            if (session?.kioskDeviceId) {
              const paired = await assertKioskDeviceSession(db, session.kioskDeviceId, scope.clanId);
              if (!paired) {
                return c.json(
                  { error: "Wall display is not paired", kiosk_unpaired: true },
                  401
                );
              }
              c.set("kioskDeviceId", session.kioskDeviceId);
            }
          }
          c.set("user", scope.user);
          c.set("clanId", scope.clanId);
          c.set("scope", scope);
          c.set("clanAccess", access);
          if (support) c.set("impersonation", support.impersonation);
          return next();
        }
      } catch (err) {
        const status = err instanceof Error && "status" in err
          ? (err as { status: number }).status
          : 500;
        const expired = err instanceof Error && "impersonationExpired" in err;
        return c.json(
          {
            error: err instanceof Error ? err.message : "Internal error",
            ...(expired ? { impersonation_expired: true } : {}),
          },
          status as ContentfulStatusCode
        );
      }
      return c.json({ error: "Not authenticated" }, 401);
    },

    requireAdmin(c, next): Promise<Response | void> {
      const user = c.get("user") as LoggedInUser | undefined;
      if (user && user.is_admin) return next();
      return Promise.resolve(c.json({ error: "Admin required" }, 403));
    },

    async requireOperator(c, next): Promise<Response | void> {
      const operator = await currentOperator(c);
      if (!operator) return c.json({ error: "Instance operator required" }, 403);
      c.set("operator", operator);
      return next();
    },

    async setSession(c, userId, clanId) {
      deleteCookie(c, impersonationCookieName, { path: "/" });
      const token = await signSession(secret, { userId, clanId });
      setCookie(c, sessionCookieName, token, {
        httpOnly: true,
        sameSite: "Lax",
        path: "/",
        maxAge: 30 * 24 * 3600,
        secure: cookieSecure,
      });
    },

    async setKioskSession(c, userId, clanId, kioskDeviceId) {
      deleteCookie(c, impersonationCookieName, { path: "/" });
      const token = await signSession(secret, { userId, clanId, kioskDeviceId });
      setCookie(c, sessionCookieName, token, {
        httpOnly: true,
        sameSite: "Lax",
        path: "/",
        maxAge: 30 * 24 * 3600,
        secure: cookieSecure,
      });
    },

    async setOperatorSession(c, operatorId) {
      deleteCookie(c, impersonationCookieName, { path: "/" });
      const token = await signOperatorSession(secret, { operatorId });
      setCookie(c, operatorSessionCookieName, token, {
        httpOnly: true,
        sameSite: "Lax",
        path: "/",
        maxAge: 12 * 3600,
        secure: cookieSecure,
      });
    },

    async setImpersonationSession(c, data) {
      const token = await signImpersonationSession(secret, data);
      setCookie(c, impersonationCookieName, token, {
        httpOnly: true,
        sameSite: "Lax",
        path: "/",
        maxAge: Math.max(1, Math.floor((data.exp - Date.now()) / 1000)),
        secure: cookieSecure,
      });
    },

    clearSession(c) {
      deleteCookie(c, sessionCookieName, { path: "/" });
      deleteCookie(c, operatorSessionCookieName, { path: "/" });
      deleteCookie(c, impersonationCookieName, { path: "/" });
    },

    clearImpersonationSession(c) {
      deleteCookie(c, impersonationCookieName, { path: "/" });
    },

    currentSession: cookieSession,

    currentOperator,

    currentImpersonation,

    async scope(c) {
      const support = await impersonationScope(c);
      if (support) {
        c.set("impersonation", support.impersonation);
        return support.scope;
      }
      return sessionScope(c);
    },

    scopeFromCookieHeader,

    userById,
  };
}

export function getScope(c: Context): RequestScope {
  const scope = c.get("scope") as RequestScope | undefined;
  if (!scope) throw new Error("Request scope is missing");
  return scope;
}

export function getDb(c: Context): DbClient {
  const scope = c.get("scope") as RequestScope | undefined;
  return scope?.db ?? getContainerDb();
}

export function currentImpersonationPayload(c: Context): ImpersonationPayload | null {
  return (c.get("impersonation") as ImpersonationPayload | undefined) ?? null;
}

// Run an async core function and translate its result/errors to an HTTP
// response. HttpError carries status + message; anything else is a 500.
export async function respond(
  c: Context,
  fn: () => Promise<unknown> | unknown,
  opts: { status?: number } = {}
): Promise<Response> {
  try {
    const data = await fn();
    if (opts.status === 204) {
      c.status(204);
      return c.body(null);
    }
    if (opts.status) c.status(opts.status as StatusCode);
    return c.json(data);
  } catch (err) {
    if (err instanceof Error && "status" in (err as { status?: unknown })) {
      const status = (err as unknown as { status: number }).status;
      const upgradePath = (err as unknown as { upgrade_path?: unknown }).upgrade_path;
      const retryAfter = (err as unknown as { retryAfterSeconds?: unknown }).retryAfterSeconds;
      const impersonationExpired = (err as unknown as { impersonationExpired?: unknown }).impersonationExpired;
      const field = (err as unknown as { field?: unknown }).field;
      const code = (err as unknown as { code?: unknown }).code;
      const errors = (err as unknown as { errors?: unknown }).errors;
      if (typeof retryAfter === "number") c.header("Retry-After", String(retryAfter));
      return c.json(
        {
          error: err.message,
          ...(typeof upgradePath === "string" ? { upgrade_path: upgradePath } : {}),
          ...(typeof retryAfter === "number" ? { retry_after_seconds: retryAfter } : {}),
          ...(impersonationExpired ? { impersonation_expired: true } : {}),
          ...(typeof field === "string" ? { field } : {}),
          ...(typeof code === "string" ? { code } : {}),
          ...(Array.isArray(errors) ? { errors } : {}),
        },
        status as ContentfulStatusCode
      );
    }
    console.error(err);
    return c.json({ error: "Internal error" }, 500);
  }
}

export function readJson(c: Context): Promise<Record<string, unknown>> {
  return c.req.json().catch(() => ({}));
}

// Hono middleware: 403 unless the current user has the capability.
export function requireCap(db: DbClient, module: string, cap: string) {
  return async (c: Context, next: Next): Promise<Response | void> => {
    const user = c.get("user") as LoggedInUser | undefined;
    if (await hasCap(db, user, module, cap)) return next();
    return c.json({ error: "Your role doesn't allow this action." }, 403);
  };
}

// Tenant-aware twin: reads the validated scope from the request instead of
// closing over the global db at module-registration time.
export function requireScopeCap(module: string, cap: string) {
  return async (c: Context, next: Next): Promise<Response | void> => {
    const scope = c.get("scope") as RequestScope | undefined;
    if (!scope) return c.json({ error: "Not authenticated" }, 401);
    if (await hasCap(scope.db, scope.user, module, cap)) return next();
    return c.json({ error: "Your role doesn't allow this action." }, 403);
  };
}

export function requireWritableClan() {
  return async (c: Context, next: Next): Promise<Response | void> => {
    const scope = c.get("scope") as RequestScope | undefined;
    if (!scope) return c.json({ error: "Not authenticated" }, 401);
    const method = c.req.method.toUpperCase();
    if (["GET", "HEAD", "OPTIONS"].includes(method) || c.req.path.toLowerCase().includes("/export")) {
      return next();
    }
    if (c.get("impersonation")) {
      return c.json(
        { error: "Support impersonation is read-only", read_only: true },
        403
      );
    }
    const cached = c.get("clanAccess") as ClanAccess | undefined;
    const access = cached ?? (await getClanAccess(scope.db, scope.clanId));
    c.set("clanAccess", access);
    if (access.disabled) return c.json({ error: disabledMessage() }, 403);
    if (access.readOnly) return c.json({ error: readOnlyMessage(access) }, 403);
    return next();
  };
}

export function numParam(c: Context, name: string): number | undefined {
  const v = c.req.param(name);
  return v === undefined ? undefined : Number(v);
}