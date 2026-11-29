import { sessionFromMe } from "./session.js";

const BASE = "/api";
let session = null;

export function setApiSession(me) {
  session = sessionFromMe(me);
}

export function getApiSession() {
  return session;
}

// The browser's IANA timezone, sent on every request so the server can compute
// "today" in the viewer's local calendar day instead of UTC.
const TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "";

async function req(path, options = {}) {
  if (!path.startsWith("/operator/")) {
    if (/\/(?:clan|clans)\//.test(path) || /clan_id/.test(options.body || "")) {
      throw new Error("Tenant context is session-scoped");
    }
  }
  const headers = {
    "Content-Type": "application/json",
    ...(TIMEZONE ? { "X-Timezone": TIMEZONE } : {}),
    ...(options.headers || {}),
  };
  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  let errorBody = null;
  if (!res.ok) {
    try {
      errorBody = await res.json();
    } catch {
      errorBody = null;
    }
  }
  if (res.status === 401) {
    const eventName = errorBody?.kiosk_unpaired
      ? "fh:kiosk-unpaired"
      : errorBody?.impersonation_expired
        ? "fh:impersonation-expired"
        : "fh:unauthorized";
    window.dispatchEvent(new Event(eventName));
    const err = new Error(errorBody?.error || "Not authenticated");
    if (errorBody?.impersonation_expired) err.impersonationExpired = true;
    if (errorBody?.kiosk_unpaired) err.kioskUnpaired = true;
    throw err;
  }
  if (!res.ok) {
    const message = errorBody?.error || `Request failed (${res.status})`;
    const err = new Error(message);
    if (errorBody?.upgrade_path) err.upgrade_path = errorBody.upgrade_path;
    if (typeof errorBody?.field === "string") err.field = errorBody.field;
    if (typeof errorBody?.code === "string") err.code = errorBody.code;
    if (Array.isArray(errorBody?.errors)) err.errors = errorBody.errors;
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}

// --- Auth --------------------------------------------------------------------
export const getMe = () => req("/auth/me");
export const getSocialProviders = () => req("/auth/social/providers");
export const getSocialSecurity = () => req("/auth/social/security");
export const getSocialPendingSignup = () => req("/auth/social/pending");
export const startSocialSignIn = (provider, intent = "login") => {
  window.location.assign(`/api/auth/social/${provider}/start?intent=${intent}`);
};
export const completeSocialSignup = (details) =>
  req("/auth/social/signup", { method: "POST", body: JSON.stringify(details) });
export const unlinkSocialProvider = (provider) =>
  req("/auth/social/unlink", {
    method: "POST",
    body: JSON.stringify({ provider }),
  });
export const login = (email, password) =>
  req("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
export const pairKiosk = (token) =>
  req("/auth/kiosk/pair", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
export const logout = () => req("/auth/logout", { method: "POST" });
export const forgotPassword = (email) =>
  req("/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
export const setPassword = (currentPassword, newPassword) =>
  req("/auth/set-password", {
    method: "POST",
    body: JSON.stringify({ current_password: currentPassword, new_password: newPassword }),
  });
export const signup = (details) =>
  req("/auth/signup", { method: "POST", body: JSON.stringify(details) });
export const acceptInvite = (details) =>
  req("/auth/invites/accept", { method: "POST", body: JSON.stringify(details) });
export const completeOnboarding = (details) =>
  req("/onboarding/complete", { method: "POST", body: JSON.stringify(details) });
export const startCheckout = (plan) =>
  req("/auth/billing/checkout", { method: "POST", body: JSON.stringify({ plan }) });
export const openBillingPortal = () =>
  req("/auth/billing/portal", { method: "POST" });
export const getBillingSummary = () => req("/auth/billing/summary");
const auditQuery = (filters = {}) => {
  const params = new URLSearchParams();
  if (filters.query) params.set("query", filters.query);
  if (filters.action) params.set("action", filters.action);
  if (filters.actorType) params.set("actor_type", filters.actorType);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.limit) params.set("limit", String(filters.limit));
  const suffix = params.toString();
  return suffix ? `?${suffix}` : "";
};
export const getClanAudit = (filters = {}) => req(`/admin/audit${auditQuery(filters)}`);
export const getInstanceAudit = (filters = {}) => req(`/operator/audit${auditQuery(filters)}`);
export const getKioskDevices = () => req("/admin/devices");
export const createKioskDevice = (label) =>
  req("/admin/devices", { method: "POST", body: JSON.stringify({ label }) });
export const renameKioskDevice = (id, label) =>
  req(`/admin/devices/${id}`, { method: "PATCH", body: JSON.stringify({ label }) });
export const regenerateKioskDevice = (id) =>
  req(`/admin/devices/${id}/regenerate`, { method: "POST" });
export const revokeKioskDevice = (id) =>
  req(`/admin/devices/${id}/revoke`, { method: "POST" });
export const transferOwnership = (userId, reason) =>
  req("/auth/billing/transfer-owner", {
    method: "POST",
    body: JSON.stringify({ user_id: userId, reason }),
  });
export const getOperatorBillingSummary = (clanId) =>
  req(`/operator/clans/${clanId}/billing/summary`);
export const getOperatorSession = () => req("/operator/session");
export const operatorLogin = (username, password) =>
  req("/operator/login", { method: "POST", body: JSON.stringify({ username, password }) });
export const startImpersonation = (clanId, details) =>
  req(`/operator/clans/${clanId}/impersonate`, {
    method: "POST",
    body: JSON.stringify(details),
  });
export const endImpersonation = (details) =>
  req("/operator/impersonation/end", { method: "POST", body: JSON.stringify(details) });
export const getOperatorClans = (filters = {}) => {
  const params = new URLSearchParams();
  if (filters.query) params.set("query", filters.query);
  if (filters.status) params.set("status", filters.status);
  if (filters.plan) params.set("plan", filters.plan);
  const suffix = params.toString();
  return req(`/operator/clans${suffix ? `?${suffix}` : ""}`);
};
export const getOperatorClan = (clanId) => req(`/operator/clans/${clanId}`);
export const getOperatorClanLifecycle = (clanId) => req(`/operator/clans/${clanId}/lifecycle`);
export const exportOperatorClan = (clanId, details = {}) => {
  const params = new URLSearchParams();
  if (details.reason) params.set("reason", details.reason);
  if (details.override) params.set("override", "true");
  const suffix = params.toString();
  return req(`/operator/clans/${clanId}/export${suffix ? `?${suffix}` : ""}`);
};
export const anonymizeOperatorClan = (clanId, details) =>
  req(`/operator/clans/${clanId}/anonymize`, { method: "POST", body: JSON.stringify(details) });
export const deleteOperatorClan = (clanId, details) =>
  req(`/operator/clans/${clanId}/delete`, { method: "POST", body: JSON.stringify(details) });
export const operatorSetPricing = (clanId, details) =>
  req(`/operator/clans/${clanId}/pricing`, { method: "POST", body: JSON.stringify(details) });
export const operatorSetStatus = (clanId, details) =>
  req(`/operator/clans/${clanId}/status`, { method: "POST", body: JSON.stringify(details) });
export const operatorSetQuotas = (clanId, details) =>
  req(`/operator/clans/${clanId}/quotas`, { method: "POST", body: JSON.stringify(details) });
export const operatorRefund = (clanId, details) =>
  req(`/operator/clans/${clanId}/billing/refund`, {
    method: "POST",
    body: JSON.stringify(details),
  });
export const operatorCancelSubscription = (clanId, details) =>
  req(`/operator/clans/${clanId}/billing/cancel`, {
    method: "POST",
    body: JSON.stringify(details),
  });
export const operatorReconcileBilling = (clanId, details) =>
  req(`/operator/clans/${clanId}/billing/reconcile`, {
    method: "POST",
    body: JSON.stringify(details),
  });

// --- Modules / nav -----------------------------------------------------------
export const getModules = () => req("/modules");

// --- Tasks -------------------------------------------------------------------
export const getTasks = (userId) => req(userId ? `/tasks?user_id=${userId}` : "/tasks");
export const getTodayTasks = () => req("/tasks/today");
export const createTask = (task) => req("/tasks", { method: "POST", body: JSON.stringify(task) });
export const quickAddTask = (name, assignedIds) =>
  req("/tasks/quick-add", {
    method: "POST",
    body: JSON.stringify({ name, ...(assignedIds?.length ? { assigned_ids: assignedIds } : {}) }),
  });
export const completeTask = (id) => req(`/tasks/${id}/complete`, { method: "PATCH" });
export const uncompleteTask = (id) => req(`/tasks/${id}/uncomplete`, { method: "PATCH" });
export const skipTask = (id) => req(`/tasks/${id}/skip`, { method: "PATCH" });
export const reviewTask = (id) => req(`/tasks/${id}/review`, { method: "PATCH" });
export const unreviewTask = (id) => req(`/tasks/${id}/unreview`, { method: "PATCH" });
export const assignTask = (id, userIds) =>
  req(`/tasks/${id}/assign`, { method: "PATCH", body: JSON.stringify({ user_ids: userIds }) });
export const updateTask = (id, fields) =>
  req(`/tasks/${id}`, { method: "PATCH", body: JSON.stringify(fields) });
export const deleteTask = (id) => req(`/tasks/${id}`, { method: "DELETE" });

// --- Lists -------------------------------------------------------------------
export const getLists = () => req("/lists");
export const createList = (name) => req("/lists", { method: "POST", body: JSON.stringify({ name }) });
export const deleteList = (id) => req(`/lists/${id}`, { method: "DELETE" });
export const addListItem = (listId, text) =>
  req(`/lists/${listId}/items`, { method: "POST", body: JSON.stringify({ text }) });
export const toggleListItem = (itemId, checked) =>
  req(`/lists/items/${itemId}`, { method: "PATCH", body: JSON.stringify({ checked }) });
export const updateListItem = (itemId, text) =>
  req(`/lists/items/${itemId}/text`, { method: "PATCH", body: JSON.stringify({ text }) });
export const moveListItem = (itemId, listId) =>
  req(`/lists/items/${itemId}/move`, { method: "PATCH", body: JSON.stringify({ list_id: listId }) });
export const deleteListItem = (itemId) => req(`/lists/items/${itemId}`, { method: "DELETE" });

// --- Meal plan ---------------------------------------------------------------
export const getMealWeek = (start) => req(`/meal-plan/week?start=${start}`);
export const setMealEntry = (date, slot, text) =>
  req(`/meal-plan/${date}/${slot}`, { method: "PUT", body: JSON.stringify({ text }) });

// --- Calendar ----------------------------------------------------------------
export const getCalendarEvents = (start, end) =>
  req(`/calendar?start=${encodeURIComponent(start)}${end ? `&end=${encodeURIComponent(end)}` : ""}`);
export const getCalendarConnections = () => req("/calendar/connections");
export const createCalendarConnection = (conn) =>
  req("/calendar/connections", { method: "POST", body: JSON.stringify(conn) });
export const updateCalendarConnection = (id, patch) =>
  req(`/calendar/connections/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
export const deleteCalendarConnection = (id) => req(`/calendar/connections/${id}`, { method: "DELETE" });
export const syncCalendar = () => req("/calendar/sync", { method: "POST" });

// --- Dashboard ---------------------------------------------------------------
export const getDashboard = (userId) => req(userId ? `/dashboard?user_id=${userId}` : "/dashboard");
export const getDashboardSettings = () => req("/dashboard/settings");
export const setDashboardSettings = (s) =>
  req("/dashboard/settings", { method: "POST", body: JSON.stringify(s) });
export const geocode = (q) => req(`/dashboard/geocode?q=${encodeURIComponent(q)}`);
export const reverseGeocode = (lat, lon) =>
  req(`/dashboard/reverse-geocode?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`);

// --- Admin -------------------------------------------------------------------
export const getAdminModules = () => req("/admin/modules");
export const setModuleEnabled = (name, enabled) =>
  req(`/admin/modules/${name}`, { method: "PATCH", body: JSON.stringify({ enabled }) });
export const exportClanData = () => req("/admin/export");
export const getAdminSettings = () => req("/admin/settings");
export const setAdminSettings = (s) =>
  req("/admin/settings", { method: "POST", body: JSON.stringify(s) });
export const getHolidays = () => req("/admin/holidays");
export const createHoliday = (holiday) =>
  req("/admin/holidays", { method: "POST", body: JSON.stringify(holiday) });
export const updateHoliday = (id, holiday) =>
  req(`/admin/holidays/${id}`, { method: "PATCH", body: JSON.stringify(holiday) });
export const deleteHoliday = (id) => req(`/admin/holidays/${id}`, { method: "DELETE" });
export const getRoles = () => req("/admin/roles");
export const getRoleCapabilities = () => req("/admin/role-capabilities");
export const createRole = (role) =>
  req("/admin/roles", { method: "POST", body: JSON.stringify(role) });
export const updateRole = (id, role) =>
  req(`/admin/roles/${id}`, { method: "PATCH", body: JSON.stringify(role) });
export const deleteRole = (id) => req(`/admin/roles/${id}`, { method: "DELETE" });
export const getMembers = () => req("/members");
export const createMember = (member) =>
  req("/admin/members", { method: "POST", body: JSON.stringify(member) });
export const updateMember = (id, fields) =>
  req(`/admin/members/${id}`, { method: "PATCH", body: JSON.stringify(fields) });
export const deleteMember = (id) => req(`/admin/members/${id}`, { method: "DELETE" });
export const unlockMember = (id) => req(`/admin/members/${id}/unlock`, { method: "POST" });
export const resetMemberPassword = (id) =>
  req(`/admin/members/${id}/reset-password`, { method: "POST" });
export const getMemberModules = (id) => req(`/admin/members/${id}/modules`);
export const setMemberModule = (id, module, enabled) =>
  req(`/admin/members/${id}/modules`, {
    method: "PATCH",
    body: JSON.stringify({ module, enabled }),
  });
export const uploadPhoto = (data, name) =>
  req("/admin/photos", { method: "POST", body: JSON.stringify({ data, name }) });

// --- Own profile (header avatar menu) -----------------------------------------
// Self-service, so any signed-in member can use it — not just admins. The server
// accepts only `theme` and `photo_url` from this body.
export const updateOwnProfile = (fields) =>
  req("/auth/profile", { method: "PATCH", body: JSON.stringify(fields) });
export const uploadMyPhoto = (data) =>
  req("/auth/profile/photo", { method: "POST", body: JSON.stringify({ data }) });

// --- Task config (categories) ------------------------------------------------
export const getTaskSettings = () => req("/tasks/settings");
export const getTaskCategories = () => req("/tasks/categories");
export const createTaskCategory = (c) =>
  req("/tasks/categories", { method: "POST", body: JSON.stringify(c) });
export const updateTaskCategory = (id, c) =>
  req(`/tasks/categories/${id}`, { method: "PATCH", body: JSON.stringify(c) });
export const deleteTaskCategory = (id) =>
  req(`/tasks/categories/${id}`, { method: "DELETE" });

export const checkContent = (field, value) =>
  req("/moderation/check", {
    method: "POST",
    body: JSON.stringify({ field, value }),
  });
export const checkPublicContent = (field, value) =>
  req("/moderation-public/check", {
    method: "POST",
    body: JSON.stringify({ field, value }),
  });
export const getClanModerationPolicy = () => req("/moderation-policy/policy");
export const addClanAllowTerm = (term) =>
  req("/moderation-policy/policy/allow", { method: "POST", body: JSON.stringify({ term }) });
export const removeClanAllowTerm = (id) =>
  req(`/moderation-policy/policy/allow/${id}`, { method: "DELETE" });
export const addClanBlockTerm = (term) =>
  req("/moderation-policy/policy/block", { method: "POST", body: JSON.stringify({ term }) });
export const removeClanBlockTerm = (id) =>
  req(`/moderation-policy/policy/block/${id}`, { method: "DELETE" });
export const getGlobalModerationTerms = () => req("/operator/moderation/terms");
export const addGlobalModerationTerm = (term) =>
  req("/operator/moderation/terms", { method: "POST", body: JSON.stringify({ term }) });
export const removeGlobalModerationTerm = (id) =>
  req(`/operator/moderation/terms/${id}`, { method: "DELETE" });