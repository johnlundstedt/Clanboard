export type SocialProviderId = "google" | "microsoft";

export interface SocialProviderConfig {
  id: SocialProviderId;
  label: string;
  clientId: string;
  clientSecret: string;
  callbackUrl: string;
  issuer: string;
  audience: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUrl: string;
}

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
  session: {
    secret: string;
  };
  siteUrl?: string;
  demoMode: boolean;
  demoResetEnabled: boolean;
  demoResetCron?: string;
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
  social: {
    google?: SocialProviderConfig;
    microsoft?: SocialProviderConfig;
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

const SOCIAL_ENDPOINTS = {
  google: {
    label: "Google",
    issuer: "https://accounts.google.com",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    jwksUrl: "https://www.googleapis.com/oauth2/v3/certs",
  },
  microsoft: {
    label: "Microsoft",
    issuer: "https://login.microsoftonline.com/consumers/v2.0",
    authorizationEndpoint: "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize",
    tokenEndpoint: "https://login.microsoftonline.com/consumers/oauth2/v2.0/token",
    jwksUrl: "https://login.microsoftonline.com/consumers/discovery/v2.0/keys",
  },
} as const;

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

function cronExpression(source: ConfigSource, name: string): string | undefined {
  const raw = optionalText(source, name);
  if (!raw) return undefined;
  const fields = raw.split(/\s+/);
  const validField = (field: string): boolean => {
    const [base, step, ...extra] = field.split("/");
    if (extra.length || (step !== undefined && !/^\d+$/.test(step))) return false;
    if (step !== undefined && Number(step) === 0) return false;
    if (base === "*") return true;
    if (/^\d+$/.test(base)) return true;
    if (/^\d+-\d+$/.test(base)) {
      const [from, to] = base.split("-").map(Number);
      return from <= to;
    }
    return /^\d+(?:,\d+)+$/.test(base);
  };
  if (fields.length !== 5 || !fields.every(validField)) {
    throw new Error(`${name} must be a standard five-field cron expression`);
  }
  return fields.join(" ");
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
  const config: AppConfig = {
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
    session: {
      secret: text(source, "SESSION_SECRET", "clanboard-dev-secret-change-me"),
    },
    siteUrl: optionalHttpUrl(source, "SITE_URL"),
    demoMode: boolean(source, "DEMO_MODE", false),
    demoResetEnabled: boolean(source, "DEMO_RESET_ENABLED", false),
    demoResetCron: cronExpression(source, "DEMO_RESET_CRON"),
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
    social: buildSocialConfig(source),
  };
  assertSocialCallbackOrigins(config);
  return config;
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

function requireAbsoluteUrl(value: string, name: string): string {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("invalid protocol");
    return value;
  } catch {
    throw new Error(`${name} must be an absolute HTTP URL`);
  }
}

function optionalHttpUrl(source: ConfigSource, name: string): string | undefined {
  const value = optionalText(source, name);
  return value ? requireAbsoluteUrl(value, name).replace(/\/+$/, "") : undefined;
}

function buildSocialProvider(
  source: ConfigSource,
  id: SocialProviderConfig["id"],
  prefix: string,
  defaults: (typeof SOCIAL_ENDPOINTS)[SocialProviderConfig["id"]]
): SocialProviderConfig | undefined {
  const clientId = optionalText(source, `${prefix}_CLIENT_ID`);
  const clientSecret = optionalText(source, `${prefix}_CLIENT_SECRET`);
  const callbackUrl = optionalText(source, `${prefix}_CALLBACK_URL`);
  if (!clientId && !clientSecret && !callbackUrl) return undefined;
  if (!clientId || !clientSecret || !callbackUrl) {
    throw new Error(`${prefix} requires client id, client secret, and callback URL`);
  }

  const authority = id === "microsoft" ? optionalText(source, "SOCIAL_MICROSOFT_AUTHORITY") : undefined;
  if (authority && authority.toLowerCase() !== "consumers") {
    throw new Error("SOCIAL_MICROSOFT_AUTHORITY must be 'consumers' for personal accounts");
  }

  const issuer = requireAbsoluteUrl(
    optionalText(source, `${prefix}_ISSUER`) || defaults.issuer,
    `${prefix}_ISSUER`
  );
  const authorizationEndpoint = requireAbsoluteUrl(
    optionalText(source, `${prefix}_AUTHORIZATION_URL`) || defaults.authorizationEndpoint,
    `${prefix}_AUTHORIZATION_URL`
  );
  const tokenEndpoint = requireAbsoluteUrl(
    optionalText(source, `${prefix}_TOKEN_URL`) || defaults.tokenEndpoint,
    `${prefix}_TOKEN_URL`
  );
  const jwksUrl = requireAbsoluteUrl(
    optionalText(source, `${prefix}_JWKS_URL`) || defaults.jwksUrl,
    `${prefix}_JWKS_URL`
  );

  if (
    id === "microsoft" &&
    ![issuer, authorizationEndpoint, tokenEndpoint, jwksUrl].every((value) =>
      value.includes("/consumers/")
    )
  ) {
    throw new Error("Microsoft social endpoints must use the personal accounts authority");
  }

  return {
    id,
    label: defaults.label,
    clientId,
    clientSecret,
    callbackUrl: requireAbsoluteUrl(callbackUrl, `${prefix}_CALLBACK_URL`),
    issuer,
    audience: clientId,
    authorizationEndpoint,
    tokenEndpoint,
    jwksUrl,
  };
}

function buildSocialConfig(source: ConfigSource): AppConfig["social"] {
  return {
    google: buildSocialProvider(source, "google", "SOCIAL_GOOGLE", SOCIAL_ENDPOINTS.google),
    microsoft: buildSocialProvider(
      source,
      "microsoft",
      "SOCIAL_MICROSOFT",
      SOCIAL_ENDPOINTS.microsoft
    ),
  };
}

function assertSocialCallbackOrigins(config: AppConfig): void {
  if (!config.siteUrl) return;
  const expected = new URL(config.siteUrl).origin;
  for (const provider of [config.social.google, config.social.microsoft]) {
    if (!provider) continue;
    if (new URL(provider.callbackUrl).origin !== expected) {
      throw new Error(
        `SOCIAL_${provider.id.toUpperCase()}_CALLBACK_URL must use the same origin as SITE_URL`
      );
    }
  }
}

let current: AppConfig | null = null;

export function initConfig(source: ConfigSource): AppConfig {
  current = loadConfig(source);
  return current;
}

export function getConfig(): AppConfig {
  return current ?? (current = loadConfig(process.env));
}
