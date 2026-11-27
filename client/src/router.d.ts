export interface ClanRoute {
  slug: string | null;
  view: string | null;
  token: string | null;
  success?: boolean;
  section?: string | null;
  pair?: boolean;
}

export function readClanRoute(pathname?: string, search?: string): ClanRoute;
export function clanPath(slug: string, view?: string, suffix?: string): string;
