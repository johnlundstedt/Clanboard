import { getConfig } from "./config.js";
import { badRequest, HttpError } from "./errors.js";

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateLimitBucket>();

export class RateLimitError extends HttpError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super(429, "Too many attempts. Try again later.");
    this.name = "RateLimitError";
    this.retryAfterSeconds = Math.max(1, retryAfterSeconds);
  }
}

export interface RateLimitContext {
  action:
    | "signup"
    | "verification"
    | "kiosk-pair"
    | "moderation-check"
    | "social-start"
    | "social-callback"
    | "social-signup"
    | "social-link"
    | "social-unlink";
  key: string;
  now?: () => number;
  limit?: number;
  windowMs?: number;
}

export function checkRateLimit(ctx: RateLimitContext): void {
  const cfg = getConfig().abuse;
  const limit =
    ctx.limit ??
    (ctx.action === "signup" ? cfg.signupLimit : cfg.verificationLimit);
  const windowMs = ctx.windowMs ?? cfg.windowSeconds * 1000;
  const now = ctx.now?.() ?? Date.now();
  const bucketKey = `${ctx.action}:${ctx.key}`;
  const bucket = buckets.get(bucketKey);

  if (!bucket || bucket.resetAt <= now) {
    buckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
    return;
  }
  if (bucket.count >= limit) {
    throw new RateLimitError(Math.ceil((bucket.resetAt - now) / 1000));
  }
  bucket.count += 1;
}

export function resetRateLimits(): void {
  buckets.clear();
}

export interface CaptchaContext {
  token?: unknown;
  remoteIp?: string;
  fetchImpl?: typeof fetch;
}

export async function validateCaptcha(ctx: CaptchaContext): Promise<void> {
  const cfg = getConfig().abuse.captcha;
  const token = typeof ctx.token === "string" ? ctx.token.trim() : "";

  if (!token) {
    if (cfg.required) throw badRequest("Captcha verification is required");
    return;
  }
  if (!cfg.secretKey) {
    if (cfg.required) {
      throw Object.assign(new Error("Captcha verification is not configured"), {
        status: 500,
      });
    }
    return;
  }

  const form = new URLSearchParams({ secret: cfg.secretKey, response: token });
  if (ctx.remoteIp) form.set("remoteip", ctx.remoteIp);
  const fetchImpl = ctx.fetchImpl ?? globalThis.fetch;
  const response = await fetchImpl(cfg.verifyUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form,
  });
  if (!response.ok) throw badRequest("Captcha verification failed");

  let result: { success?: boolean };
  try {
    result = (await response.json()) as { success?: boolean };
  } catch {
    throw badRequest("Captcha verification failed");
  }
  if (!result.success) throw badRequest("Captcha verification failed");
}
