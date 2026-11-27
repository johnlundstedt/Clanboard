import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { hashPassword } from "../src/core/auth.js";
import { initContainerDb } from "../src/core/container-db.js";
import {
  isPhotoKeyForClan,
  photoKey,
  type StorageAdapter,
} from "../src/core/storage.js";
import { createFsStorage } from "../src/core/storage-fs.js";
import { createR2Storage } from "../src/core/storage-r2.js";
import { createSecurity, getScope } from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { signSession } from "../src/web/session.js";
import * as s from "../src/schema.js";
import { closeD1, getTestR2, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const SECRET = "test-upload-secret";

describe("upload serving tenant isolation", () => {
  let db: TestDatabase;
  let securityLayer: ReturnType<typeof createSecurity>;
  let alphaCookie: string;
  let betaCookie: string;
  const roots: string[] = [];

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    securityLayer = createSecurity(db.db, SECRET);
    initSecurity(securityLayer);

    await db.db.insert(s.clans).values({ id: 2, slug: "second", name: "Second" }).run();
    const [ada] = await db.db
      .insert(s.users)
      .values({ clanId: 1, name: "Ada", passwordHash: await hashPassword("secret"), loginEnabled: true })
      .returning()
      .all();
    const [grace] = await db.db
      .insert(s.users)
      .values({ clanId: 2, name: "Grace", passwordHash: await hashPassword("secret"), loginEnabled: true })
      .returning()
      .all();
    alphaCookie = `clanboard_session=${await signSession(SECRET, { userId: ada!.id!, clanId: 1 })}`;
    betaCookie = `clanboard_session=${await signSession(SECRET, { userId: grace!.id!, clanId: 2 })}`;
  });

  afterAll(async () => {
    await closeD1();
    for (const root of roots) rmSync(root, { recursive: true, force: true });
    await db.close();
  });

  function makeApp(adapter: StorageAdapter): Hono {
    const app = new Hono();
    app.get("/uploads/*", securityLayer.authenticated, async (c) => {
      let key: string;
      try {
        key = decodeURIComponent(c.req.path.slice("/uploads/".length));
      } catch {
        return new Response("Not found", { status: 404 });
      }
      if (!isPhotoKeyForClan(key, getScope(c).clanId)) {
        return new Response("Not found", { status: 404 });
      }
      const file = await adapter.get(key);
      if (!file) return new Response("Not found", { status: 404 });
      return new Response(file.bytes, {
        status: 200,
        headers: { "Content-Type": file.contentType },
      });
    });
    return app;
  }

  const backends = [
    {
      name: "fs",
      make: async () => {
        const root = mkdtempSync(join(tmpdir(), "clan-upload-"));
        roots.push(root);
        return createFsStorage(root);
      },
    },
    { name: "r2", make: async () => createR2Storage(await getTestR2()) },
  ];

  for (const backend of backends) {
    describe(`upload routes (${backend.name})`, () => {
      let adapter: StorageAdapter;
      let app: Hono;

      beforeEach(async () => {
        await closeD1();
        adapter = await backend.make();
        app = makeApp(adapter);
      });

      it("serves an upload to its own clan and denies foreign or anonymous sessions", async () => {
        const key = photoKey(1, "Ada", "png");
        await adapter.put(key, PNG, "image/png");

        const own = await app.request(`/uploads/${key}`, { headers: { cookie: alphaCookie } });
        expect(own.status).toBe(200);
        expect(own.headers.get("content-type")).toBe("image/png");
        expect(Buffer.from(await own.arrayBuffer()).equals(Buffer.from(PNG))).toBe(true);

        const foreign = await app.request(`/uploads/${key}`, { headers: { cookie: betaCookie } });
        expect(foreign.status).toBe(404);
        const anonymous = await app.request(`/uploads/${key}`);
        expect(anonymous.status).toBe(401);
      });

      it("denies a key under another clan's prefix", async () => {
        const key = photoKey(2, "Grace", "png");
        await adapter.put(key, PNG, "image/png");

        const res = await app.request(`/uploads/${key}`, { headers: { cookie: alphaCookie } });
        expect(res.status).toBe(404);
      });
    });
  }
});
