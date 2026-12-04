import { Hono } from "hono";
import { badRequest } from "../../core/errors.js";
import {
  operatorCancelSubscription,
  operatorReconcileBilling,
  operatorRefund,
  getOperatorBillingSummary,
} from "../../core/operator-billing.js";
import { verifyOperatorCredentials } from "../../core/operators.js";
import {
  getClanLifecycleStatus,
  operatorAnonymizeClan,
  operatorDeleteClan,
  operatorExportClan,
} from "../../core/clan-data.js";
import { getOperatorClanDetail, listOperatorClans } from "../../core/operator-portfolio.js";
import { listInstanceAuditEntries } from "../../core/audit.js";
import {
  operatorSetPricingOverride,
  operatorSetQuotaOverrides,
  operatorSetStatusOverride,
} from "../../core/operator-overrides.js";
import {
  endOperatorImpersonation,
  startOperatorImpersonation,
} from "../../core/operator-impersonation.js";
import { getDb, readJson, respond } from "../../web/helpers.js";
import { requireOperator, security } from "../../web/security.js";
import { checkRateLimit } from "../../core/abuse.js";
import {
  addGlobalBlockTerm,
  listGlobalBlockTerms,
  removeGlobalBlockTerm,
} from "../../core/moderation.js";
import { refreshAllCalendarModerationFlags } from "../../core/calendar.js";
import { notifyCalendar } from "../../web/events.js";

function clientIp(c) {
  return (
    c.req.header("cf-connecting-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    c.req.header("x-real-ip") ||
    "unknown"
  );
}

function operator(c) {
  const current = c.get("operator");
  if (!current) throw Object.assign(new Error("Instance operator required"), { status: 403 });
  return current;
}

function clanId(c) {
  const value = Number(c.req.param("clanId"));
  if (!Number.isInteger(value) || value <= 0) throw badRequest("Invalid clan id");
  return value;
}

function reason(body) {
  const value = typeof body.reason === "string" ? body.reason.trim() : "";
  if (!value) throw badRequest("Reason is required");
  return value;
}

function lifecycleInput(c, body = {}) {
  const overrideValue = body.override ?? body.grace_override ?? c.req.query("override");
  const suppliedReason = body.reason ?? body.audit_reason ?? c.req.query("reason");
  return {
    operatorId: operator(c).id,
    reason: typeof suppliedReason === "string" ? suppliedReason.trim() || undefined : undefined,
    override: overrideValue === true || overrideValue === "true" || overrideValue === "1",
  };
}

const app = new Hono();

app.post("/login", (c) =>
  respond(c, async () => {
    checkRateLimit({ action: "signup", key: `${clientIp(c)}:operator` });
    const body = await readJson(c);
    const found = await verifyOperatorCredentials(getDb(c), body.username, body.password);
    if (!found) throw badRequest("Invalid operator credentials");
    await security().setOperatorSession(c, found.id);
    return { ok: true, operator: found };
  })
);

app.use("*", requireOperator);

app.get("/session", (c) => respond(c, () => ({ ok: true, operator: operator(c) })));

app.get("/moderation/terms", (c) =>
  respond(c, () => listGlobalBlockTerms(getDb(c)))
);

app.post("/moderation/terms", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const term = await addGlobalBlockTerm(getDb(c), { type: "operator", id: operator(c).id }, body.term);
    const clanIds = await refreshAllCalendarModerationFlags(getDb(c));
    clanIds.forEach(notifyCalendar);
    return term;
  }, { status: 201 })
);

app.delete("/moderation/terms/:id", (c) =>
  respond(c, async () => {
    await removeGlobalBlockTerm(getDb(c), { type: "operator", id: operator(c).id }, Number(c.req.param("id")));
    const clanIds = await refreshAllCalendarModerationFlags(getDb(c));
    clanIds.forEach(notifyCalendar);
    return null;
  }, { status: 204 })
);

app.post("/impersonation/end", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const session = await security().currentImpersonation(c);
    if (session) {
      await endOperatorImpersonation(getDb(c), operator(c).id, session, { reason: reason(body) });
    }
    security().clearImpersonationSession(c);
    return { ok: true };
  })
);

app.post("/clans/:clanId/impersonate", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const result = await startOperatorImpersonation(getDb(c), clanId(c), operator(c).id, {
      reason: reason(body),
      userId: body.user_id ?? body.userId,
    });
    await security().setImpersonationSession(c, result.session);
    return {
      ok: true,
      read_only: true,
      clan: result.clan,
      user: result.user,
      expires_at: new Date(result.session.exp).toISOString(),
      impersonation: result.impersonation,
    };
  })
);

app.get("/clans", (c) =>
  respond(c, () =>
    listOperatorClans(getDb(c), operator(c).id, {
      query: c.req.query("query"),
      status: c.req.query("status"),
      plan: c.req.query("plan"),
    })
  )
);

app.get("/audit", (c) =>
  respond(c, () => {
    const q = c.req.query();
    return listInstanceAuditEntries(getDb(c), {
      query: q.query,
      action: q.action,
      actorType: q.actor_type,
      from: q.from,
      to: q.to,
      limit: q.limit ? Number(q.limit) : undefined,
    });
  })
);

app.get("/clans/:clanId", (c) =>
  respond(c, () => getOperatorClanDetail(getDb(c), operator(c).id, clanId(c)))
);

app.get("/clans/:clanId/lifecycle", (c) =>
  respond(c, () => getClanLifecycleStatus(getDb(c), clanId(c)))
);

app.get("/clans/:clanId/export", (c) =>
  respond(c, () => operatorExportClan(getDb(c), clanId(c), lifecycleInput(c)))
);

app.post("/clans/:clanId/anonymize", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    return operatorAnonymizeClan(getDb(c), clanId(c), lifecycleInput(c, body));
  })
);

app.post("/clans/:clanId/delete", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    return operatorDeleteClan(getDb(c), clanId(c), lifecycleInput(c, body));
  })
);

app.post("/clans/:clanId/pricing", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    return operatorSetPricingOverride(getDb(c), clanId(c), {
      operatorId: operator(c).id,
      reason: reason(body),
      monthly: body.monthly ?? body.price_monthly,
      yearly: body.yearly ?? body.price_yearly,
    });
  })
);

app.post("/clans/:clanId/status", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    return operatorSetStatusOverride(getDb(c), clanId(c), {
      operatorId: operator(c).id,
      reason: reason(body),
      operationalStatus: body.operational_status ?? body.operationalStatus,
      statusReason: body.status_reason ?? body.statusReason,
    });
  })
);

app.post("/clans/:clanId/quotas", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    return operatorSetQuotaOverrides(getDb(c), clanId(c), {
      operatorId: operator(c).id,
      reason: reason(body),
      memberQuota: body.member_quota ?? body.memberQuota,
      calendarQuota: body.calendar_quota ?? body.calendarQuota,
      uploadQuota: body.upload_quota ?? body.uploadQuota,
    });
  })
);

app.get("/clans/:clanId/billing/summary", (c) =>
  respond(c, async () => {
    return getOperatorBillingSummary(getDb(c), clanId(c), { operatorId: operator(c).id });
  })
);

app.post("/clans/:clanId/billing/refund", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    return operatorRefund(getDb(c), clanId(c), {
      operatorId: operator(c).id,
      reason: reason(body),
      paymentIntentId: body.payment_intent_id ?? body.paymentIntentId,
      chargeId: body.charge_id ?? body.chargeId,
    });
  })
);

app.post("/clans/:clanId/billing/cancel", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    return operatorCancelSubscription(getDb(c), clanId(c), {
      operatorId: operator(c).id,
      reason: reason(body),
      subscriptionId: body.subscription_id ?? body.subscriptionId,
    });
  })
);

app.post("/clans/:clanId/billing/reconcile", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    return operatorReconcileBilling(getDb(c), clanId(c), {
      operatorId: operator(c).id,
      reason: reason(body),
      subscriptionId: body.subscription_id ?? body.subscriptionId,
    });
  })
);

export default { app };
