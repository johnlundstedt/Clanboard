export const IMPERSONATION_TTL_MS = 15 * 60 * 1000;

export interface ImpersonationSessionData {
  id: string;
  operatorId: number;
  clanId: number;
  userId: number;
  readOnly: true;
  exp: number;
}

export interface ImpersonationPayload {
  active: true;
  read_only: true;
  session_id: string;
  operator_id: number;
  operator_username: string;
  clan_id: number;
  user_id: number;
  expires_at: string;
  message: string;
}
