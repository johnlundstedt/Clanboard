export interface AppConfig {
  defaultClan: {
    adminEmail: string;
    name: string;
  };
  stripe: {
    secretKey?: string;
    webhookSecret?: string;
    priceMonthly?: string;
    priceYearly?: string;
  };
  operator: {
    username: string;
    secret?: string;
  };
  trialDays: number;
  inviteTtlHours: number;
  deletionGraceDays: number;
  quotas: {
    members: number;
    calendars: number;
    uploadBytes: number;
  };
  abuse: {
    signupLimit: number;
    verificationLimit: number;
    windowSeconds: number;
    captcha: {
      required: boolean;
      provider: string;
      secretKey?: string;
      verifyUrl: string;
    };
  };
}

export type ConfigSource = object;

const DEFAULTS = {
  adminEmail: "admin@clanboard.local",
  clanName: "My Clan",
  trialDays: 30,
  inviteTtlHours: 72,
  deletionGraceDays: 30,
  memberQuota: 10,
  calendarQuota: 5,
  uploadByteQuota: 100 * 1024 * 1024,
  signupRateLimit: 20,
  verificationRateLimit: 20,
  rateLimitWindowSeconds: 600,
  operatorUsername: "operator",
  captchaProvider: "turnstile",
  turnstileVerifyUrl: "https://challenges.cloudflare.com/turnstile/v0/siteverify",
  recaptchaVerifyUrl: "https://www.google.com/recaptcha/api/siteverify",
};

function read(source: ConfigSource, name: string): string | undefined {
  const candidate = source as Record<string, unknown>;
  const value = candidate[name];
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

function text(source: ConfigSource, name: string, fallback: string): string {
  return read(source, name) || fallback;
}

function optionalText(source: ConfigSource, name: string): string | undefined {
  return read(source, name);
}

function boolean(source: ConfigSource, name: string, fallback: boolean): boolean {
  const raw = read(source, name);
  if (!raw) return fallback;
  if (raw === "1" || raw.toLowerCase() === "true") return true;
  if (raw === "0" || raw.toLowerCase() === "false") return false;
  throw new Error(`${name} must be true or false, received ${JSON.stringify(raw)}`);
}

function positiveInt(source: ConfigSource, name: string, fallback: number): number {
  const raw = read(source, name);
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, received ${JSON.stringify(raw)}`);
  }
  return value;
}

function nonNegativeInt(source: ConfigSource, name: string, fallback: number): number {
  const raw = read(source, name);
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${name} must be a non-negative integer, received ${JSON.stringify(raw)}`);
  }
  return value;
}

export function loadConfig(source: ConfigSource): AppConfig {
  return {
    defaultClan: {
      adminEmail: text(source, "ADMIN_EMAIL", DEFAULTS.adminEmail).toLowerCase(),
      name: text(source, "CLAN_NAME", DEFAULTS.clanName),
    },
    stripe: {
      secretKey: optionalText(source, "STRIPE_SECRET_KEY"),
      webhookSecret: optionalText(source, "STRIPE_WEBHOOK_SECRET"),
      priceMonthly: optionalText(source, "STRIPE_PRICE_MONTHLY"),
      priceYearly: optionalText(source, "STRIPE_PRICE_YEARLY"),
    },
    operator: {
      username: text(source, "OPERATOR_USERNAME", DEFAULTS.operatorUsername).toLowerCase(),
      secret:
        optionalText(source, "OPERATOR_SECRET") ??
        optionalText(source, "OPERATOR_PASSWORD") ??
        optionalText(source, "INSTANCE_OPERATOR_SECRET"),
    },
    trialDays: positiveInt(source, "TRIAL_DAYS", DEFAULTS.trialDays),
    inviteTtlHours: positiveInt(source, "INVITE_TTL_HOURS", DEFAULTS.inviteTtlHours),
    deletionGraceDays: nonNegativeInt(source, "DELETION_GRACE_DAYS", DEFAULTS.deletionGraceDays),
    quotas: {
      members: positiveInt(source, "QUOTA_MEMBERS", DEFAULTS.memberQuota),
      calendars: positiveInt(source, "QUOTA_CALENDARS", DEFAULTS.calendarQuota),
      uploadBytes: positiveInt(source, "QUOTA_UPLOAD_BYTES", DEFAULTS.uploadByteQuota),
    },
    abuse: {
      signupLimit: positiveInt(source, "SIGNUP_RATE_LIMIT", DEFAULTS.signupRateLimit),
      verificationLimit: positiveInt(
        source,
        "VERIFICATION_RATE_LIMIT",
        DEFAULTS.verificationRateLimit
      ),
      windowSeconds: positiveInt(
        source,
        "RATE_LIMIT_WINDOW_SECONDS",
        DEFAULTS.rateLimitWindowSeconds
      ),
      captcha: buildCaptchaConfig(source),
    },
  };
}

function buildCaptchaConfig(source: ConfigSource): AppConfig["abuse"]["captcha"] {
  const provider = text(source, "CAPTCHA_PROVIDER", DEFAULTS.captchaProvider).toLowerCase();
  const secretKey =
    optionalText(source, "CAPTCHA_SECRET_KEY") ?? optionalText(source, "CAPTCHA_SECRET");
  const verifyUrl =
    optionalText(source, "CAPTCHA_VERIFY_URL") ??
    (provider === "recaptcha" ? DEFAULTS.recaptchaVerifyUrl : DEFAULTS.turnstileVerifyUrl);
  return {
    required: boolean(source, "CAPTCHA_REQUIRED", !!secretKey),
    provider,
    secretKey,
    verifyUrl,
  };
}

let current: AppConfig | null = null;

export function initConfig(source: ConfigSource): AppConfig {
  current = loadConfig(source);
  return current;
}

export function getConfig(): AppConfig {
  return current ?? (current = loadConfig(process.env));
}
