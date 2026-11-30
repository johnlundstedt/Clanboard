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

  it("normalizes SITE_URL and rejects non-HTTP origins", () => {
    expect(loadConfig({ SITE_URL: " https://test.clanboard.app/ " }).siteUrl).toBe(
      "https://test.clanboard.app"
    );
    expect(() => loadConfig({ SITE_URL: "ftp://test.clanboard.app" })).toThrowError(
      /SITE_URL must be an absolute HTTP URL/
    );
  });

  it("defaults demo reset configuration to disabled", () => {
    const config = loadConfig({});
    expect(config.demoMode).toBe(false);
    expect(config.demoResetEnabled).toBe(false);
    expect(config.demoResetCron).toBeUndefined();
  });

  it("loads demo reset configuration", () => {
    const config = loadConfig({
      DEMO_MODE: "true",
      DEMO_RESET_ENABLED: "1",
      DEMO_RESET_CRON: "  0  */6  * * *  ",
    });
    expect(config.demoMode).toBe(true);
    expect(config.demoResetEnabled).toBe(true);
    expect(config.demoResetCron).toBe("0 */6 * * *");
  });

  it("rejects malformed demo reset cron expressions", () => {
    expect(() => loadConfig({ DEMO_RESET_CRON: "every six hours" })).toThrowError(
      /DEMO_RESET_CRON must be a standard five-field cron expression/
    );
    expect(() => loadConfig({ DEMO_RESET_CRON: "0 */6 * *" })).toThrowError(
      /DEMO_RESET_CRON must be a standard five-field cron expression/
    );
  });

  it("rejects social callbacks outside SITE_URL", () => {
    expect(() =>
      loadConfig({
        SITE_URL: "https://test.clanboard.app",
        SOCIAL_GOOGLE_CLIENT_ID: "client",
        SOCIAL_GOOGLE_CLIENT_SECRET: "secret",
        SOCIAL_GOOGLE_CALLBACK_URL: "https://clanboard.app/api/auth/social/google/callback",
      })
    ).toThrowError(/same origin as SITE_URL/);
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
