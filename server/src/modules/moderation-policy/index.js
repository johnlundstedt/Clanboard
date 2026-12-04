import { Hono } from "hono";
import { refreshCalendarModerationFlags } from "../../core/calendar.js";
import {
  addClanAllowTerm,
  addClanBlockTerm,
  listClanPolicyTerms,
  removeClanAllowTerm,
  removeClanBlockTerm,
} from "../../core/moderation.js";
import { notifyCalendar } from "../../web/events.js";
import { getDb, getScope, numParam, readJson, respond } from "../../web/helpers.js";

const app = new Hono();

async function refresh(db, clanId) {
  await refreshCalendarModerationFlags(db, clanId);
  notifyCalendar(clanId);
}

function actor(c) {
  const user = c.get("user");
  return { type: "member", id: Number(user?.id ?? 0) };
}

app.get("/policy", (c) =>
  respond(c, () => listClanPolicyTerms(getDb(c), getScope(c).clanId))
);

app.post("/policy/allow", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const scope = getScope(c);
    const term = await addClanAllowTerm(getDb(c), scope.clanId, actor(c), body.term);
    await refresh(getDb(c), scope.clanId);
    return term;
  }, { status: 201 })
);

app.delete("/policy/allow/:id", (c) =>
  respond(c, async () => {
    const scope = getScope(c);
    await removeClanAllowTerm(getDb(c), scope.clanId, actor(c), numParam(c, "id"));
    await refresh(getDb(c), scope.clanId);
    return null;
  }, { status: 204 })
);

app.post("/policy/block", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const scope = getScope(c);
    const term = await addClanBlockTerm(getDb(c), scope.clanId, actor(c), body.term);
    await refresh(getDb(c), scope.clanId);
    return term;
  }, { status: 201 })
);

app.delete("/policy/block/:id", (c) =>
  respond(c, async () => {
    const scope = getScope(c);
    await removeClanBlockTerm(getDb(c), scope.clanId, actor(c), numParam(c, "id"));
    await refresh(getDb(c), scope.clanId);
    return null;
  }, { status: 204 })
);

export default {
  name: "moderation-policy",
  system: true,
  navLabel: "Language policy",
  app,
};
