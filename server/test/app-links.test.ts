import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as s from "../src/schema.js";
import * as email from "../src/core/email.js";
import { APP_BASE, absoluteAppUrl, appUrl } from "../src/core/app-paths.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

// Links the server generates for people to open in the app must land under
// /app; the site root is the marketing homepage.

describe("app path helpers", () => {
  it("prefixes app-relative paths with /app", () => {
    expect(APP_BASE).toBe("/app");
    expect(appUrl()).toBe("/app");
    expect(appUrl("/")).toBe("/app");
    expect(appUrl("/kiosk/pair?token=abc")).toBe("/app/kiosk/pair?token=abc");
    expect(appUrl("billing")).toBe("/app/billing");
  });

  it("builds absolute URLs without doubled slashes", () => {
    expect(absoluteAppUrl("https://clanboard.app", "/billing/success")).toBe(
      "https://clanboard.app/app/billing/success"
    );
    expect(absoluteAppUrl("https://clanboard.app/", "/login")).toBe("https://clanboard.app/app/login");
  });
});

describe("email links", () => {
  let db: TestDatabase;
  const sent: Array<{ subject: string; text: string }> = [];

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    await db.db.insert(s.settings).values({ key: "resend_api_key", value: "re_test" }).run();
    await db.db.insert(s.settings).values({ key: "site_url", value: "https://family.example" }).run();
  });

  afterAll(async () => {
    await db.close();
  });

  afterEach(() => {
    sent.length = 0;
    vi.unstubAllGlobals();
  });

  function captureEmail() {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)));
        return new Response("{}", { status: 200 });
      })
    );
  }

  it("invitation email links to /app/invite", async () => {
    captureEmail();
    await email.sendInviteEmail(db.db, "kid@example.test", "Frasers", "tok+1");
    expect(sent[0].text).toContain("https://family.example/app/invite?token=tok%2B1");
  });

  it("welcome email signs in at /app/login", async () => {
    captureEmail();
    await email.sendWelcomeEmail(db.db, "owner@example.test");
    expect(sent[0].text).toContain("Sign in at https://family.example/app/login");
  });

  it("temporary password email signs in at /app/login", async () => {
    captureEmail();
    await email.sendTemporaryPasswordEmail(db.db, "kid@example.test", "Temp-Pass1!", "reset");
    expect(sent[0].text).toContain("Sign in at https://family.example/app/login");
  });
});
