import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { getApiSession, setApiSession } from "../src/api.js";
import { shouldRejectClanRoute } from "../src/session.js";

const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src");
const source = readFileSync(join(srcDir, "api.js"), "utf8");

assert.equal((source.match(/\bfetch\(/g) || []).length, 1, "all requests go through req()");
assert(!/X-Clan|clan-id/i.test(source), "no client-supplied clan header");
assert(source.includes('path.startsWith("/operator/")'), "non-operator paths reject tenant ids");

const blocks = source.split(/\nexport const /).slice(1);
for (const block of blocks) {
  const name = block.match(/^(\w+)/)?.[1] || "unknown";
  if (block.includes('"/operator/') || block.includes("`/operator/")) continue;
  assert(
    !/\bclanId\b|clan_id/.test(block),
    `${name} must not accept a client-supplied clan id`
  );
}

setApiSession({ id: 7, clan_id: 3, clan_slug: "smiths", impersonation: { active: true } });
assert.deepEqual(getApiSession(), {
  userId: 7,
  clanId: 3,
  clanSlug: "smiths",
  impersonating: true,
});
setApiSession(null);
assert.equal(getApiSession(), null);

const signedIn = { clan_slug: "smiths" };
assert.equal(shouldRejectClanRoute(signedIn, { slug: "other" }), true);
assert.equal(shouldRejectClanRoute(signedIn, { slug: "smiths" }), false);
assert.equal(shouldRejectClanRoute(null, { slug: "other" }), false);

console.log("api session scoping verified");
