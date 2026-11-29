import { afterEach, describe, expect, it, vi } from "vitest";
import {
  signSocialCookie,
  verifySocialCookie,
  type SocialAuthState,
  type SocialPendingState,
} from "../src/web/social-cookies.js";

describe("social cookies", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("round-trips an authorization state", async () => {
    const token = await signSocialCookie("secret", {
      purpose: "login",
      provider: "google",
      state: "state-1",
      nonce: "nonce-1",
      codeVerifier: "verifier-1",
    });
    const value = await verifySocialCookie<SocialAuthState>("secret", token, "login");
    expect(value).toMatchObject({
      purpose: "login",
      provider: "google",
      state: "state-1",
      nonce: "nonce-1",
      codeVerifier: "verifier-1",
    });
    expect(value?.exp).toBeGreaterThan(Date.now());
  });

  it("round-trips a pending signup state", async () => {
    const token = await signSocialCookie("secret", {
      purpose: "pending-signup",
      provider: "microsoft",
      identityId: 7,
      email: "owner@example.com",
    });
    const value = await verifySocialCookie<SocialPendingState>(
      "secret",
      token,
      "pending-signup"
    );
    expect(value).toMatchObject({
      provider: "microsoft",
      identityId: 7,
      email: "owner@example.com",
    });
  });

  it("rejects tampered cookies", async () => {
    const token = await signSocialCookie("secret", {
      purpose: "link",
      provider: "google",
      state: "state-1",
      nonce: "nonce-1",
      codeVerifier: "verifier-1",
      userId: 4,
      clanId: 2,
    });
    const tampered = `${token.slice(0, -1)}${token.endsWith("a") ? "b" : "a"}`;
    expect(await verifySocialCookie("secret", tampered, "link")).toBeNull();
    expect(await verifySocialCookie("different-secret", token, "link")).toBeNull();
  });

  it("rejects expired cookies", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const token = await signSocialCookie(
      "secret",
      {
        purpose: "login",
        provider: "google",
        state: "state-1",
        nonce: "nonce-1",
        codeVerifier: "verifier-1",
      },
      1000
    );
    vi.setSystemTime(new Date("2026-01-01T00:00:02Z"));
    expect(await verifySocialCookie("secret", token, "login")).toBeNull();
  });

  it("rejects purpose mismatch", async () => {
    const token = await signSocialCookie("secret", {
      purpose: "login",
      provider: "google",
      state: "state-1",
      nonce: "nonce-1",
      codeVerifier: "verifier-1",
    });
    expect(await verifySocialCookie("secret", token, "link")).toBeNull();
    expect(await verifySocialCookie("secret", token, "pending-signup")).toBeNull();
  });
});
