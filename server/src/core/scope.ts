import type { LoggedInUser } from "./caps.js";
import type { DbClient } from "./db.js";

export interface ScopeUser extends LoggedInUser {
  clanId: number;
}

export interface RequestScope {
  db: DbClient;
  clanId: number;
  user: ScopeUser;
}

export function createScope(db: DbClient, clanId: number, user: ScopeUser): RequestScope {
  if (!Number.isInteger(clanId) || clanId <= 0) throw new Error("Invalid tenant scope");
  if (!user || !Number.isInteger(user.id) || user.id <= 0) {
    throw new Error("Invalid user scope");
  }
  if (user.clanId !== clanId) throw new Error("Session clan does not match user");
  return { db, clanId, user };
}
