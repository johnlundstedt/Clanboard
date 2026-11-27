import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkRateLimit,
  RateLimitError,
  resetRateLimits,
  validateCaptcha,
} from "../src/core/abuse.js";
import { initConfig } from "../src/core/config.js";

describe("signup abuse controls", () => {
  beforeEach(() => {
    initConfig({
      SIGNUP_RATE_LIMIT: "2",
      VERIFICATION_RATE_LIMIT: "3",
      RATE_LIMIT_WINDOW_SECONDS: "60",
    });
    resetRateLimits();
  });

  afterEach(() => {
    initConfig({});
    resetRateLimits();
  });

  it("rejects attempts beyond the configured window and keeps actions separate", () => {
    const now = 1_000_000;
    const ctx = { action: "signup", key: "203.0.113.1", now: () => now } as const;

    checkRateLimit(ctx);
    checkRateLimit(ctx);
    expect(() => checkRateLimit(ctx)).toThrowError(RateLimitError);
    try {
      checkRateLimit(ctx);
    } catch (err) {
      expect(err).toMatchObject({ status: 429, retryAfterSeconds: 60 });
    }

    checkRateLimit({ ...ctx, key: "203.0.113.2" });
    checkRateLimit({ ...ctx, action: "verification" });
    checkRateLimit({ action: "signup", key: ctx.key, now: () => now + 60_001 });
  });

  it("requires a captcha token when hosted policy enables it", async () => {
    initConfig({
      CAPTCHA_REQUIRED: "true",
      CAPTCHA_SECRET_KEY: "captcha-secret",
    });
    await expect(validateCaptcha({ token: "" })).rejects.toMatchObject({
      status: 400,
      message: "Captcha verification is required",
    });
    await expect(validateCaptcha({ token: "   " })).rejects.toMatchObject({ status: 400 });
  });

  it("validates captcha tokens against the configured provider", async () => {
    initConfig({
      CAPTCHA_SECRET_KEY: "captcha-secret",
      CAPTCHA_VERIFY_URL: "https://captcha.test/verify",
    });
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return { ok: true, json: async () => ({ success: true }) } as Response;
    }) as typeof fetch;

    await expect(
      validateCaptcha({ token: "token-123", remoteIp: "203.0.113.9", fetchImpl })
    ).resolves.toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://captcha.test/verify");
    const body = calls[0].init.body as URLSearchParams;
    expect(body.get("secret")).toBe("captcha-secret");
    expect(body.get("response")).toBe("token-123");
    expect(body.get("remoteip")).toBe("203.0.113.9");
  });

  it("rejects invalid captcha responses", async () => {
    initConfig({ CAPTCHA_SECRET_KEY: "captcha-secret" });
    const fetchImpl = (async () =>
      ({ ok: true, json: async () => ({ success: false }) }) as Response) as typeof fetch;
    await expect(validateCaptcha({ token: "bad", fetchImpl })).rejects.toMatchObject({
      status: 400,
      message: "Captcha verification failed",
    });
  });

  it("accepts missing captcha tokens when hosted policy disables captcha", async () => {
    initConfig({});
    await expect(validateCaptcha({ token: "" })).resolves.toBeUndefined();
  });
});
