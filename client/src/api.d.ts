export type SocialProviderId = "google" | "microsoft";

export interface SocialProvider {
  id: SocialProviderId;
  label: string;
}

export interface SignInMethods {
  password: boolean;
  providers: SocialProviderId[];
}

export interface SocialPendingSignup {
  provider: SocialProviderId;
  email: string;
  name: string;
}

export interface SocialSignupDetails {
  clan_name: string;
  admin_name: string;
  billing_email?: string;
}

export interface SocialProvidersResponse {
  providers: SocialProvider[];
}

export interface SocialUnlinkResponse extends SignInMethods {
  ok: true;
}

export function getSocialProviders(): Promise<SocialProvidersResponse>;
export function getSocialSecurity(): Promise<SignInMethods>;
export function getSocialPendingSignup(): Promise<SocialPendingSignup>;
export function startSocialSignIn(provider: SocialProviderId, intent?: "login" | "link"): void;
export function completeSocialSignup(details: SocialSignupDetails): Promise<unknown>;
export function unlinkSocialProvider(provider: SocialProviderId): Promise<SocialUnlinkResponse>;
