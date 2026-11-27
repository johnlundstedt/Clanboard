import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket, type WebSocketInstance } from "ws";
import { hashPassword } from "../src/core/auth.js";
import { initContainerDb } from "../src/core/container-db.js";
import { broadcast, closeRealtime, setupRealtime } from "../src/realtime.js";
import { createSecurity } from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { signSession } from "../src/web/session.js";
import * as s from "../src/schema.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "test-realtime-secret";

describe("websocket tenant rooms", () => {
  let db: TestDatabase;
  let securityLayer: ReturnType<typeof createSecurity>;
  let server: Server;
  let port: number;
  let alphaToken: string;
  let betaToken: string;
  const sockets: WebSocketInstance[] = [];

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
    alphaToken = await signSession(SECRET, { userId: ada!.id!, clanId: 1 });
    betaToken = await signSession(SECRET, { userId: grace!.id!, clanId: 2 });

    server = createServer((_req, res) => res.end("ok"));
    setupRealtime(server, async (cookieHeader) =>
      (await securityLayer.scopeFromCookieHeader(cookieHeader))?.clanId ?? null
    );
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    for (const socket of sockets) socket.close();
    closeRealtime();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
  });

  function connect(token: string | null): Promise<WebSocketInstance> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: token ? { cookie: `clanboard_session=${token}` } : {},
      });
      socket.once("open", () => {
        sockets.push(socket);
        resolve(socket);
      });
      socket.once("error", reject);
    });
  }

  function nextMessage(socket: WebSocketInstance, waitMs = 200): Promise<Record<string, unknown> | null> {
    return new Promise((resolve) => {
      const finish = (value: Record<string, unknown> | null) => {
        clearTimeout(timer);
        socket.off("message", onMessage);
        resolve(value);
      };
      const onMessage = (data: Buffer) => {
        finish(JSON.parse(data.toString()) as Record<string, unknown>);
      };
      const timer = setTimeout(() => finish(null), waitMs);
      socket.on("message", onMessage);
    });
  }

  it("delivers only a clan's own table events to that clan's sockets", async () => {
    const alpha = await connect(alphaToken);
    const beta = await connect(betaToken);

    broadcast("tasks", { clanId: 1 });
    expect(await nextMessage(alpha)).toMatchObject({ type: "change", table: "tasks", clanId: 1 });
    expect(await nextMessage(beta)).toBeNull();

    broadcast("lists", { clanId: 2 });
    expect(await nextMessage(beta)).toMatchObject({ type: "change", table: "lists", clanId: 2 });
    expect(await nextMessage(alpha)).toBeNull();
  });

  it("rejects sockets without a valid clan-bound session", async () => {
    await expect(connect(null)).rejects.toThrow(/401|Unauthorized/i);
    await expect(connect(await signSession(SECRET, { userId: 999, clanId: 1 }))).rejects.toThrow();
  });
});
