// Outgoing email via the Resend HTTP API. The API key and canonical site URL
// live in deployment config; the legacy site_url setting is only a fallback.

import type { DbClient } from "./db.js";
import { absoluteAppUrl } from "./app-paths.js";
import { getSetting } from "./db.js";
import { getConfig } from "./config.js";

const FROM = "Clanboard <no-reply@clanboard.app>";

export interface EmailOptions {
  to: string;
  subject: string;
  text: string;
}

// Resolved from the deployment config at boot. The legacy admin-settings row
// ("resend_api_key") is kept purely as a fallback so un-configured dev boxes
// and the test suite keep working without a secret installed.
export interface EmailConfig {
  resendApiKey: string | null;
}

let emailConfig: EmailConfig = { resendApiKey: null };

export function initEmailConfig(cfg: Partial<EmailConfig>): void {
  emailConfig = { ...emailConfig, ...cfg };
}

async function configuredApiKey(db: DbClient): Promise<string | null> {
  return emailConfig.resendApiKey ?? (await getSetting(db, "resend_api_key"));
}

// True when a Resend API key is available (config binding or legacy setting).
export async function emailConfigured(db: DbClient): Promise<boolean> {
  return !!(await configuredApiKey(db));
}

// Send a plain-text email through Resend. Throws a 400 when no API key is
// configured, so callers (member creation) can fail loudly in the admin UI.
export async function sendEmail(db: DbClient, opts: EmailOptions): Promise<void> {
  const apiKey = await configuredApiKey(db);
  if (!apiKey) {
    throw Object.assign(new Error("Email sending is not configured. Add a RESEND_API_KEY secret in the deployment config."), {
      status: 400,
    });
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: FROM, to: opts.to, subject: opts.subject, text: opts.text }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error(`[email] Resend error ${res.status}: ${detail}`);
    throw Object.assign(new Error("Could not send email right now — please try again later."), {
      status: 502,
    });
  }
}

export type SiteUrlSource = "environment" | "settings" | "default";

export interface SiteUrlInfo {
  url: string;
  source: SiteUrlSource;
}

export async function siteUrlInfo(db: DbClient, clanId = 1): Promise<SiteUrlInfo> {
  const configured = getConfig().siteUrl;
  if (configured) return { url: configured, source: "environment" };
  const setting = await getSetting(db, "site_url", clanId);
  if (setting) return { url: setting.replace(/\/+$/, ""), source: "settings" };
  return { url: "https://clanboard.app", source: "default" };
}

export async function siteUrl(db: DbClient, clanId = 1): Promise<string> {
  return (await siteUrlInfo(db, clanId)).url;
}

export async function sendWelcomeEmail(db: DbClient, to: string): Promise<void> {
  const base = await siteUrl(db);
  await sendEmail(db, {
    to,
    subject: "Welcome to Clanboard!",
    text: `Welcome to Clanboard!

Your account is ready. Sign in at ${absoluteAppUrl(base, "/login")} — add it to your home screen (PWA) from the address bar and you'll have the whole family board one tap away.

You'll get a separate email with a temporary password for your first sign-in.`,
  });
}

export async function sendInviteEmail(
  db: DbClient,
  to: string,
  clanName: string,
  token: string
): Promise<void> {
  const base = (await siteUrl(db)).replace(/\/$/, "");
  await sendEmail(db, {
    to,
    subject: `You're invited to ${clanName} on Clanboard`,
    text: `You've been invited to join ${clanName}.

Accept the invitation:

${absoluteAppUrl(base, `/invite?token=${encodeURIComponent(token)}`)}

The link expires in 72 hours.`,
  });
}

export async function sendTemporaryPasswordEmail(
  db: DbClient,
  to: string,
  password: string,
  reason: "welcome" | "reset"
): Promise<void> {
  const base = await siteUrl(db);
  const subject = reason === "welcome" ? "Your Clanboard temporary password" : "Your Clanboard password has been reset";
  await sendEmail(db, {
    to,
    subject,
    text: `${subject}.

Your temporary password is:

  ${password}

Sign in at ${absoluteAppUrl(base, "/login")} with your member name and this password. You'll be asked to choose a new password on your first sign-in.`,
  });
}