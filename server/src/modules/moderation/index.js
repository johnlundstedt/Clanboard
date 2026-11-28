import { Hono } from "hono";
import { checkRateLimit } from "../../core/abuse.js";
import { evaluateContent } from "../../core/moderation.js";
import { getDb, getScope, readJson, respond } from "../../web/helpers.js";

const app = new Hono();

app.post("/check", (c) =>
  respond(c, async () => {
    const scope = getScope(c);
    const user = c.get("user");
    checkRateLimit({
      action: "moderation-check",
      key: `${scope.clanId}:${user?.id ?? "unknown"}`,
      limit: 60,
      windowMs: 60_000,
    });
    const body = await readJson(c);
    const field = typeof body.field === "string" && body.field.trim() ? body.field.trim() : "value";
    return evaluateContent(getDb(c), scope.clanId, body.value, field);
  })
);

export default {
  name: "moderation",
  system: true,
  app,
};
