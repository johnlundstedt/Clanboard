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

  it("leaves social providers disabled without complete configuration", () => {
    expect(loadConfig({}).social).toEqual({ google: undefined, microsoft: undefined });
    expect(() =>
      loadConfig({ SOCIAL_GOOGLE_CLIENT_ID: "client", SOCIAL_GOOGLE_CLIENT_SECRET: "secret" })
    ).toThrowError(/requires client id/);
  });

  it("loads Google social configuration", () => {
    const config = loadConfig({
      SOCIAL_GOOGLE_CLIENT_ID: "google-client",
      SOCIAL_GOOGLE_CLIENT_SECRET: "google-secret",
      SOCIAL_GOOGLE_CALLBACK_URL: "https://app.test/api/auth/social/google/callback",
    });
    expect(config.social.google).toMatchObject({
      id: "google",
      label: "Google",
      clientId: "google-client",
      audience: "google-client",
      issuer: "https://accounts.google.com",
    });
  });

  it("rejects organizational Microsoft authorities", () => {
    expect(() =>
      loadConfig({
        SOCIAL_MICROSOFT_CLIENT_ID: "ms-client",
        SOCIAL_MICROSOFT_CLIENT_SECRET: "ms-secret",
        SOCIAL_MICROSOFT_CALLBACK_URL: "https://app.test/api/auth/social/microsoft/callback",
        SOCIAL_MICROSOFT_AUTHORITY: "organizations",
      })
    ).toThrowError(/personal accounts/);
  });

  it("rejects Microsoft endpoint overrides outside the personal authority", () => {
    expect(() =>
      loadConfig({
        SOCIAL_MICROSOFT_CLIENT_ID: "ms-client",
        SOCIAL_MICROSOFT_CLIENT_SECRET: "ms-secret",
        SOCIAL_MICROSOFT_CALLBACK_URL: "https://app.test/api/auth/social/microsoft/callback",
        SOCIAL_MICROSOFT_ISSUER: "https://login.microsoftonline.com/common/v2.0",
      })
    ).toThrowError(/personal accounts authority/);
  });
});
