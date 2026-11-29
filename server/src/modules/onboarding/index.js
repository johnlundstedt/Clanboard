import { Hono } from "hono";
import { forbidden } from "../../core/errors.js";
import { completeOnboarding } from "../../core/onboarding.js";
import { notifyUsers } from "../../web/events.js";
import {
  currentImpersonationPayload,
  getDb,
  getScope,
  readJson,
  respond,
} from "../../web/helpers.js";

const app = new Hono();

app.post("/complete", (c) =>
  respond(c, async () => {
    if (currentImpersonationPayload(c)) throw forbidden("Onboarding is unavailable while impersonating");
    const scope = getScope(c);
    const result = await completeOnboarding(
      getDb(c),
      await readJson(c),
      scope.clanId,
      scope.user.id
    );
    notifyUsers(scope.clanId);
    return result;
  })
);

export default {
  name: "onboarding",
  navLabel: null,
  system: true,
  app,
};
