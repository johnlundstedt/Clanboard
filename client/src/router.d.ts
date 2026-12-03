export type AppView =
  | "home"
  | "login"
  | "signup"
  | "social-signup"
  | "onboarding"
  | "invite"
  | "kiosk"
  | "billing"
  | "admin"
  | "operator"
  | "profile"
  | "notfound";

export interface ClanRoute {
  view: AppView;
  token: string | null;
  success?: boolean;
  section?: string | null;
  pair?: boolean;
  security?: boolean;
  socialLinked?: boolean;
}

export const APP_BASE: "/app";

export function appPath(path?: string): string;

export function isPublicRoute(route: ClanRoute | null | undefined): boolean;

export function readClanRoute(pathname?: string, search?: string): ClanRoute;
