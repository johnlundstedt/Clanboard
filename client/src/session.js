export function sessionFromMe(me) {
  if (!me) return null;
  return {
    userId: me.id,
    clanId: me.clan_id ?? null,
    impersonating: !!me.impersonation?.active,
  };
}

export function sessionClanId(session) {
  return session?.clanId ?? null;
}
