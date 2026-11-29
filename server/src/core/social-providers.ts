import { getConfig, type SocialProviderConfig, type SocialProviderId } from "./config.js";
import { unauthorized } from "./errors.js";
import { verifyIdToken, type VerifiedSocialIdentity } from "./social-oidc.js";

export function configuredSocialProviders(): SocialProviderConfig[] {
  const social = getConfig().social;
  return [social.google, social.microsoft].filter(
    (provider): provider is SocialProviderConfig => !!provider
  );
}

export function getSocialProvider(id: SocialProviderId): SocialProviderConfig {
  const provider = getConfig().social[id];
  if (!provider) throw unauthorized(`${id} sign-in is not configured`);
  return provider;
}

export async function verifyGoogleIdentity(
  idToken: string,
  nonce: string,
  fetchImpl?: typeof fetch
): Promise<VerifiedSocialIdentity> {
  return verifyIdToken({
    provider: getSocialProvider("google"),
    idToken,
    nonce,
    fetchImpl,
  });
}

export async function verifyMicrosoftIdentity(
  idToken: string,
  nonce: string,
  fetchImpl?: typeof fetch
): Promise<VerifiedSocialIdentity> {
  const provider = getSocialProvider("microsoft");
  if (
    !provider.issuer.includes("/consumers/") ||
    !provider.authorizationEndpoint.includes("/consumers/") ||
    !provider.tokenEndpoint.includes("/consumers/") ||
    !provider.jwksUrl.includes("/consumers/")
  ) {
    throw unauthorized("Personal Microsoft accounts only");
  }
  return verifyIdToken({ provider, idToken, nonce, fetchImpl });
}

export async function verifyProviderIdentity(
  id: SocialProviderId,
  idToken: string,
  nonce: string,
  fetchImpl?: typeof fetch
): Promise<VerifiedSocialIdentity> {
  return id === "google"
    ? verifyGoogleIdentity(idToken, nonce, fetchImpl)
    : verifyMicrosoftIdentity(idToken, nonce, fetchImpl);
}
