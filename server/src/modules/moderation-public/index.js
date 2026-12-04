import { Hono } from "hono";
import { checkRateLimit } from "../../core/abuse.js";
import { evaluateContent } from "../../core/moderation.js";
import { getDb, readJson, respond } from "../../web/helpers.js";

const app = new Hono();

app.post("/check", (c) =>
  respond(c, async () => {
    const key = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "public";
    checkRateLimit({
      action: "moderation-check",
      key: `public:${key}`,
      limit: 30,
      windowMs: 60_000,
    });
    const body = await readJson(c);
    const field = typeof body.field === "string" && body.field.trim() ? body.field.trim() : "value";
    return evaluateContent(getDb(c), 0, body.value, field);
  })
);

export default {
  name: "moderation-public",
  system: true,
  public: true,
  app,
};
