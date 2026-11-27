export function sessionFromMe(me) {
  if (!me) return null;
  return {
    userId: me.id,
    clanId: me.clan_id ?? null,
    clanSlug: me.clan_slug ?? null,
    impersonating: !!me.impersonation?.active,
  };
}

export function sessionClanId(session) {
  return session?.clanId ?? null;
}

export function sessionClanSlug(session) {
  return session?.clanSlug ?? null;
}

export function shouldRejectClanRoute(user, route) {
  return !!user && !!route?.slug && route.slug !== user.clan_slug;
}
