import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import * as clansCore from "../src/core/clans.js";
import * as moderation from "../src/core/moderation.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";
import * as s from "../src/schema.js";

afterAll(() => {
  moderation.configureModeration({ enabled: true });
});

it("rolls enforcement back on a copied database without changing stored content", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clanboard-moderation-"));
  const sourcePath = join(dir, "source.sqlite");
  const copiedPath = join(dir, "copied.sqlite");
  let source: TestDatabase | undefined;
  let copied: TestDatabase | undefined;

  try {
    moderation.configureModeration({ enabled: true });
    source = await makeSqliteDatabase(sourcePath);
    await source.db
      .insert(s.clans)
      .values({ id: 1, slug: "one", name: "One" })
      .onConflictDoUpdate({ target: s.clans.id, set: { slug: "one", name: "One" } })
      .run();
    await moderation.addGlobalBlockTerm(source.db, { type: "operator", id: 1 }, "d4mn");
    await expect(clansCore.setClanName(source.db, 1, "D4MN family")).rejects.toMatchObject({
      field: "clan_name",
      code: moderation.MODERATION_BLOCKED_CODE,
    });
    await source.close();
    source = undefined;

    await copyFile(sourcePath, copiedPath);
    copied = await makeSqliteDatabase(copiedPath, false);

    moderation.configureModeration({ enabled: false });
    await expect(clansCore.setClanName(copied.db, 1, "D4MN family")).resolves.toBeUndefined();
    expect((await copied.queryAll("SELECT name FROM clans WHERE id = 1"))[0]?.name).toBe("D4MN family");
    expect(await copied.queryAll("SELECT term FROM moderation_terms WHERE normalized_term = 'damn'")).toHaveLength(1);

    moderation.configureModeration({ enabled: true });
    await expect(clansCore.setClanName(copied.db, 1, "D4MN again")).rejects.toMatchObject({
      field: "clan_name",
      code: moderation.MODERATION_BLOCKED_CODE,
    });
    expect((await copied.queryAll("SELECT name FROM clans WHERE id = 1"))[0]?.name).toBe("D4MN family");
  } finally {
    await source?.close();
    await copied?.close();
    moderation.configureModeration({ enabled: true });
    await rm(dir, { recursive: true, force: true });
  }
});
