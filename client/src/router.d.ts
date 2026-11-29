export type AppView =
  | "home"
  | "login"
  | "signup"
  | "onboarding"
  | "invite"
  | "kiosk"
  | "billing"
  | "admin"
  | "operator"
  | "notfound";

export interface ClanRoute {
  view: AppView;
  token: string | null;
  success?: boolean;
  section?: string | null;
  pair?: boolean;
}

export function readClanRoute(pathname?: string, search?: string): ClanRoute;
