import { changeLog } from "../core/changes.js";

// Portable change-notification layer. Adapters call `notify*` after any state
// mutation; the change log records it for /api/changes pollers, and the
// container additionally pushes the ws broadcast (Node-only) when a hook is
// bound. The Workers entry only needs the change log (no bindWsBroadcast).

type WsHook = (table: string, payload?: Record<string, unknown>) => void;
let wsBroadcast: WsHook | null = null;

// Bind the ws push (container entry only). Passes through to realtime.js.
export function bindWsBroadcast(fn: WsHook): void {
  wsBroadcast = fn;
}

export function notify(
  table: string,
  payload: Record<string, unknown> = {},
  clanId = 1
): void {
  changeLog.record(table, clanId);
  wsBroadcast?.(table, { ...payload, clanId });
}

export const notifyList = (clanId = 1) => notify("lists", {}, clanId);
export const notifyTasks = (clanId = 1) => notify("tasks", {}, clanId);
export const notifyMealPlan = (clanId = 1) => notify("meal_plan", {}, clanId);
export const notifyCalendar = (clanId = 1) => notify("calendar", {}, clanId);
export const notifyUsers = (clanId = 1) => notify("users", {}, clanId);
export const notifyModules = (clanId = 1) => notify("modules", {}, clanId);
export const notifyDashboard = (clanId = 1) => notify("dashboard", {}, clanId);
