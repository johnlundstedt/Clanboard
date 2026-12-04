import { sql } from "drizzle-orm";
import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// Clanboard schema — single source of truth for BOTH deploy targets.
// Container (better-sqlite3) and Cloudflare (D1) share these table definitions;
// migrations are generated from here via `npm run db:generate`.

// ---------------------------------------------------------------------------
// Tenants and platform administration
// ---------------------------------------------------------------------------

export const clans = sqliteTable("clans", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  operationalStatus: text("operational_status").notNull().default("active"),
  billingStatus: text("billing_status").notNull().default("trialing"),
  statusReason: text("status_reason"),
  currency: text("currency").notNull().default("usd"),
  priceMonthly: integer("price_monthly").notNull().default(500),
  priceYearly: integer("price_yearly").notNull().default(5000),
  priceOverridden: integer("price_overridden", { mode: "boolean" }).notNull().default(false),
  memberQuota: integer("member_quota"),
  calendarQuota: integer("calendar_quota"),
  uploadQuota: integer("upload_quota"),
  operationalStatusChangedAt: text("operational_status_changed_at")
    .notNull()
    .default("1970-01-01 00:00:00"),
  billingStatusChangedAt: text("billing_status_changed_at")
    .notNull()
    .default("1970-01-01 00:00:00"),
  onboardingCompletedAt: text("onboarding_completed_at"),
  anonymizedAt: text("anonymized_at"),
  deletedAt: text("deleted_at"),
  createdAt: text("created_at")
    .notNull()
    .default(sql`(datetime('now'))`),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`(datetime('now'))`),
});

export const pricingConfig = sqliteTable("pricing_config", {
  id: integer("id").primaryKey(),
  currency: text("currency").notNull().default("usd"),
  monthlyPrice: integer("monthly_price").notNull().default(500),
  yearlyPrice: integer("yearly_price").notNull().default(5000),
  trialDays: integer("trial_days").notNull().default(30),
  memberQuota: integer("member_quota").notNull().default(10),
  calendarQuota: integer("calendar_quota").notNull().default(5),
  uploadByteQuota: integer("upload_byte_quota").notNull().default(104857600),
  updatedAt: text("updated_at")
    .notNull()
    .default(sql`(datetime('now'))`),
});

export const billingIdentities = sqliteTable("billing_identities", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  clanId: integer("clan_id")
    .notNull()
    .references(() => clans.id, { onDelete: "cascade" }),
  verifiedAt: text("verified_at"),
  trialStartedAt: text("trial_started_at"),
  trialEndsAt: text("trial_ends_at"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  billingPlan: text("billing_plan"),
  currentPeriodEnd: text("current_period_end"),
  createdAt: text("created_at")
    .notNull()
    .default(sql`(datetime('now'))`),
});

export const billingEvents = sqliteTable("billing_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  clanId: integer("clan_id").references(() => clans.id, { onDelete: "set null" }),
  processedAt: text("processed_at").notNull(),
});

export const invitations = sqliteTable(
  "invitations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .references(() => clans.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull().default("member"),
    tokenHash: text("token_hash").notNull(),
    invitedBy: integer("invited_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: text("expires_at").notNull(),
    acceptedAt: text("accepted_at"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [uniqueIndex("idx_invitations_token_hash").on(t.tokenHash), index("idx_invitations_clan").on(t.clanId)]
);

export const instanceOperators = sqliteTable("instance_operators", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: text("created_at")
    .notNull()
    .default(sql`(datetime('now'))`),
});

export const auditEntries = sqliteTable(
  "audit_entries",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id").references(() => clans.id, { onDelete: "set null" }),
    actorType: text("actor_type").notNull(),
    actorId: integer("actor_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: integer("target_id"),
    reason: text("reason"),
    oldValues: text("old_values"),
    newValues: text("new_values"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_audit_entries_clan").on(t.clanId)]
);

export const moderationTerms = sqliteTable(
  "moderation_terms",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    scope: text("scope").notNull(),
    clanId: integer("clan_id").notNull().default(0),
    kind: text("kind").notNull(),
    term: text("term").notNull(),
    normalizedTerm: text("normalized_term").notNull(),
    category: text("category"),
    createdByType: text("created_by_type").notNull(),
    createdById: integer("created_by_id").notNull(),
    updatedByType: text("updated_by_type").notNull(),
    updatedById: integer("updated_by_id").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
    updatedAt: text("updated_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [
    uniqueIndex("idx_moderation_terms_scope_clan_kind_term").on(
      t.scope,
      t.clanId,
      t.kind,
      t.normalizedTerm
    ),
    index("idx_moderation_terms_scope_clan").on(t.scope, t.clanId),
  ]
);

export const kioskDevices = sqliteTable(
  "kiosk_devices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .references(() => clans.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    status: text("status").notNull().default("pending"),
    tokenHash: text("token_hash"),
    expiresAt: text("expires_at"),
    pairedAt: text("paired_at"),
    revokedAt: text("revoked_at"),
    lastSeenAt: text("last_seen_at"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [
    index("idx_kiosk_devices_clan").on(t.clanId),
    uniqueIndex("idx_kiosk_devices_token_hash")
      .on(t.tokenHash)
      .where(sql`${t.tokenHash} IS NOT NULL`),
  ]
);

// ---------------------------------------------------------------------------
// Household (core)
// ---------------------------------------------------------------------------

export const membersRoles = sqliteTable(
  "member_roles",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [uniqueIndex("idx_member_roles_clan_name").on(t.clanId, t.name)]
);

export const users = sqliteTable(
  "users",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    photoUrl: text("photo_url"),
    birthday: text("birthday"),
    gender: text("gender"),
    roleId: integer("role_id").references(() => membersRoles.id, {
      onDelete: "set null",
    }),
    navScope: text("nav_scope").notNull().default("all"),
    theme: text("theme").notNull().default("system"), // 'system' | 'light' | 'dark'
    isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
    isKiosk: integer("is_kiosk", { mode: "boolean" }).notNull().default(false),
    systemAccount: integer("system_account", { mode: "boolean" })
      .notNull()
      .default(false),
    passwordHash: text("password_hash"),
    email: text("email"),
    loginEnabled: integer("login_enabled", { mode: "boolean" })
      .notNull()
      .default(false),
    failedAttempts: integer("failed_attempts").notNull().default(0),
    locked: integer("locked", { mode: "boolean" }).notNull().default(false),
    mustChangePassword: integer("must_change_password", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [
    index("idx_users_clan").on(t.clanId),
    uniqueIndex("idx_users_email_unique")
      .on(t.email)
      .where(sql`${t.email} IS NOT NULL`),
  ]
);

export const externalIdentities = sqliteTable(
  "external_identities",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    provider: text("provider").notNull(),
    providerSubject: text("provider_subject").notNull(),
    userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
    email: text("email"),
    emailVerifiedAt: text("email_verified_at"),
    lastUsedAt: text("last_used_at"),
    pendingExpiresAt: text("pending_expires_at"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [
    uniqueIndex("idx_external_identities_provider_subject").on(t.provider, t.providerSubject),
    index("idx_external_identities_user").on(t.userId),
    index("idx_external_identities_email").on(t.email),
  ]
);

export const roleModules = sqliteTable(
  "role_modules",
  {
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    roleId: integer("role_id")
      .notNull()
      .references(() => membersRoles.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    caps: text("caps"),
  },
  (t) => [primaryKey({ columns: [t.clanId, t.roleId, t.name] })]
);

export const modules = sqliteTable(
  "modules",
  {
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.clanId, t.name] })]
);

export const settings = sqliteTable(
  "settings",
  {
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    value: text("value"),
  },
  (t) => [primaryKey({ columns: [t.clanId, t.key] })]
);

export const userModules = sqliteTable(
  "user_modules",
  {
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.clanId, t.userId, t.name] })]
);

export const sessions = sqliteTable("sessions", {
  sid: text("sid").primaryKey(),
  data: text("data"),
  expiresAt: integer("expires_at"),
});

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

export const taskCategories = sqliteTable(
  "task_categories",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    color: text("color"),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [uniqueIndex("idx_task_categories_clan_name").on(t.clanId, t.name)]
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    categoryId: integer("category_id").references(() => taskCategories.id, {
      onDelete: "set null",
    }),
    dueAt: text("due_at"),
    requiresAdultReview: integer("requires_adult_review", { mode: "boolean" })
      .notNull()
      .default(false),
    completedAt: text("completed_at"),
    reviewedAt: text("reviewed_at"),
    recurrenceType: text("recurrence_type"),
    recurrenceInterval: integer("recurrence_interval").notNull().default(1),
    recurrencePeriod: text("recurrence_period"),
    recurrenceDaysOfWeek: text("recurrence_days_of_week"),
    recurrenceStartDate: text("recurrence_start_date"),
    recurrenceEndDate: text("recurrence_end_date"),
    recurrenceCount: integer("recurrence_count"),
    dueTime: text("due_time"),
    icon: text("icon"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_tasks_clan").on(t.clanId)]
);

export const taskAssignees = sqliteTable(
  "task_assignees",
  {
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    taskId: integer("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.clanId, t.taskId, t.userId] }),
    index("idx_task_assignees_user").on(t.userId),
  ]
);

// One row per scheduled instance of a repeating task. A job materializes
// instances ahead of time (pending, completed_at NULL), and completing one
// marks its own instance. The tasks table keeps a single rolling row for the
// current/next instance while these rows keep the per-day audit — completed
// AND skipped occurrences — so past instances can be reviewed later.
export const taskOccurrences = sqliteTable(
  "task_occurrences",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    taskId: integer("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    occurrenceDate: text("occurrence_date").notNull(),
    completedAt: text("completed_at"),
    completedBy: integer("completed_by").references(() => users.id, {
      onDelete: "set null",
    }),
    reviewedAt: text("reviewed_at"),
    skippedAt: text("skipped_at"),
  },
  (t) => [uniqueIndex("idx_task_occurrences_clan_task_date").on(t.clanId, t.taskId, t.occurrenceDate)]
);

// ---------------------------------------------------------------------------
// Holidays
// ---------------------------------------------------------------------------

// Holidays defined by an admin and shown with a countdown on the dashboard.
// `date` is always a full YYYY-MM-DD; for a recurring (annual) holiday only the
// month/day matter — the year is the original anchor and is ignored when the
// next occurrence is computed. A one-off holiday uses the full date as-is.
export const holidays = sqliteTable(
  "holidays",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    date: text("date").notNull(),
    recurring: integer("recurring", { mode: "boolean" }).notNull().default(true),
    icon: text("icon"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_holidays_clan").on(t.clanId)]
);

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export const lists = sqliteTable(
  "lists",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_lists_clan").on(t.clanId)]
);

export const listItems = sqliteTable(
  "list_items",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    listId: integer("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    checked: integer("checked", { mode: "boolean" }).notNull().default(false),
    checkedAt: text("checked_at"),
    deletedAt: text("deleted_at"),
    addedBy: text("added_by"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [index("idx_list_items_clan").on(t.clanId)]
);

// ---------------------------------------------------------------------------
// Meal plan
// ---------------------------------------------------------------------------

export const mealPlan = sqliteTable(
  "meal_plan",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    mealSlot: text("meal_slot").notNull(),
    text: text("text"),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
  },
  (t) => [uniqueIndex("idx_meal_plan_clan_date_slot").on(t.clanId, t.date, t.mealSlot)]
);

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

export const calendarConnections = sqliteTable(
  "calendar_connections",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    provider: text("provider").notNull().default("google"),
    label: text("label"),
    calendarId: text("calendar_id").notNull(),
    apiKey: text("api_key"),
    color: text("color"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    createdAt: text("created_at")
      .notNull()
      .default(sql`(datetime('now'))`),
    lastSyncedAt: text("last_synced_at"),
    lastSyncError: text("last_sync_error"),
  },
  (t) => [index("idx_calendar_connections_clan").on(t.clanId)]
);

export const calendarCache = sqliteTable(
  "calendar_cache",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    clanId: integer("clan_id")
      .notNull()
      .default(1)
      .references(() => clans.id, { onDelete: "cascade" }),
    connectionId: integer("connection_id")
      .notNull()
      .references(() => calendarConnections.id, { onDelete: "cascade" }),
    eventId: text("event_id").notNull(),
    summary: text("summary"),
    location: text("location"),
    description: text("description"),
    startAt: text("start_at"),
    endAt: text("end_at"),
    allDay: integer("all_day", { mode: "boolean" }).notNull().default(false),
    color: text("color"),
    summaryFlagged: integer("summary_flagged", { mode: "boolean" })
      .notNull()
      .default(false),
    locationFlagged: integer("location_flagged", { mode: "boolean" })
      .notNull()
      .default(false),
  },
  (t) => [uniqueIndex("idx_calendar_cache_clan_conn_event").on(t.clanId, t.connectionId, t.eventId)]
);
