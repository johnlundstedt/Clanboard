import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/core/config.js";

describe("config", () => {
  it("uses the default bootstrap owner email", () => {
    expect(loadConfig({}).defaultClan.adminEmail).toBe("admin@clanboard.local");
  });

  it("normalizes a configured bootstrap owner email", () => {
    expect(
      loadConfig({ ADMIN_EMAIL: "  Owner@Example.COM ", CLAN_SLUG: "ignored" }).defaultClan
        .adminEmail
    ).toBe("owner@example.com");
  });
});
