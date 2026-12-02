import { getConfig } from "./config.js";
import {
  applyMigrationStatements,
  migrationStatementsFromText,
  tableHasColumn,
  type MigratableDatabase,
} from "./migrations.js";

export const ONBOARDING_BACKFILL_SETTING = "system.onboarding_backfill_v1";

const TENANT_TABLE_SQL = `
CREATE TABLE \`clans\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`name\` text NOT NULL,
  \`operational_status\` text DEFAULT 'active' NOT NULL,
  \`billing_status\` text DEFAULT 'trialing' NOT NULL,
  \`status_reason\` text,
  \`operational_status_changed_at\` text DEFAULT '1970-01-01 00:00:00' NOT NULL,
  \`billing_status_changed_at\` text DEFAULT '1970-01-01 00:00:00' NOT NULL,
  \`created_at\` text DEFAULT (datetime('now')) NOT NULL,
  \`updated_at\` text DEFAULT (datetime('now')) NOT NULL
);
ALTER TABLE \`clans\` ADD \`operational_status\` text DEFAULT 'active' NOT NULL;
ALTER TABLE \`clans\` ADD \`billing_status\` text DEFAULT 'trialing' NOT NULL;
ALTER TABLE \`clans\` ADD \`status_reason\` text;
ALTER TABLE \`clans\` ADD \`currency\` text DEFAULT 'usd' NOT NULL;
ALTER TABLE \`clans\` ADD \`price_monthly\` integer DEFAULT 500 NOT NULL;
ALTER TABLE \`clans\` ADD \`price_yearly\` integer DEFAULT 5000 NOT NULL;
ALTER TABLE \`clans\` ADD \`price_overridden\` integer DEFAULT false NOT NULL;
ALTER TABLE \`clans\` ADD \`member_quota\` integer;
ALTER TABLE \`clans\` ADD \`calendar_quota\` integer;
ALTER TABLE \`clans\` ADD \`upload_quota\` integer;
ALTER TABLE \`clans\` ADD \`onboarding_completed_at\` text;
ALTER TABLE \`clans\` ADD \`anonymized_at\` text;
ALTER TABLE \`clans\` ADD \`deleted_at\` text;
ALTER TABLE \`billing_identities\` ADD \`stripe_subscription_id\` text;
ALTER TABLE \`billing_identities\` ADD \`billing_plan\` text;
ALTER TABLE \`billing_identities\` ADD \`current_period_end\` text;
ALTER TABLE \`clans\` ADD \`operational_status_changed_at\` text DEFAULT '1970-01-01 00:00:00' NOT NULL;
ALTER TABLE \`clans\` ADD \`billing_status_changed_at\` text DEFAULT '1970-01-01 00:00:00' NOT NULL;
UPDATE \`clans\` SET \`operational_status\` = 'active', \`billing_status\` = 'active' WHERE \`id\` = 1 AND \`operational_status_changed_at\` = '1970-01-01 00:00:00';
UPDATE \`clans\` SET \`operational_status_changed_at\` = datetime('now'), \`billing_status_changed_at\` = datetime('now') WHERE \`operational_status_changed_at\` = '1970-01-01 00:00:00' OR \`billing_status_changed_at\` = '1970-01-01 00:00:00';
CREATE TRIGGER IF NOT EXISTS \`clans_status_timestamps_insert\` AFTER INSERT ON \`clans\` BEGIN UPDATE \`clans\` SET \`operational_status_changed_at\` = datetime('now') WHERE \`id\` = NEW.id AND \`operational_status_changed_at\` = '1970-01-01 00:00:00'; UPDATE \`clans\` SET \`billing_status_changed_at\` = datetime('now') WHERE \`id\` = NEW.id AND \`billing_status_changed_at\` = '1970-01-01 00:00:00'; END;
CREATE TABLE \`pricing_config\` (
  \`id\` integer PRIMARY KEY NOT NULL,
  \`currency\` text DEFAULT 'usd' NOT NULL,
  \`monthly_price\` integer DEFAULT 500 NOT NULL,
  \`yearly_price\` integer DEFAULT 5000 NOT NULL,
  \`trial_days\` integer DEFAULT 30 NOT NULL,
  \`member_quota\` integer DEFAULT 10 NOT NULL,
  \`calendar_quota\` integer DEFAULT 5 NOT NULL,
  \`upload_byte_quota\` integer DEFAULT 104857600 NOT NULL,
  \`updated_at\` text DEFAULT (datetime('now')) NOT NULL
);
CREATE TABLE \`billing_identities\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`email\` text NOT NULL,
  \`clan_id\` integer NOT NULL,
  \`verified_at\` text,
  \`trial_started_at\` text,
  \`trial_ends_at\` text,
  \`stripe_customer_id\` text,
  \`stripe_subscription_id\` text,
  \`billing_plan\` text,
  \`current_period_end\` text,
  \`created_at\` text DEFAULT (datetime('now')) NOT NULL,
  FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE cascade
);
CREATE UNIQUE INDEX \`billing_identities_email_unique\` ON \`billing_identities\` (\`email\`);
CREATE TABLE \`billing_events\` (
  \`id\` text PRIMARY KEY NOT NULL,
  \`type\` text NOT NULL,
  \`clan_id\` integer,
  \`processed_at\` text NOT NULL,
  FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE set null
);
CREATE TABLE \`invitations\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`clan_id\` integer NOT NULL,
  \`email\` text NOT NULL,
  \`role\` text DEFAULT 'member' NOT NULL,
  \`token_hash\` text NOT NULL,
  \`invited_by\` integer,
  \`expires_at\` text NOT NULL,
  \`accepted_at\` text,
  \`created_at\` text DEFAULT (datetime('now')) NOT NULL,
  FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE cascade,
  FOREIGN KEY (\`invited_by\`) REFERENCES \`users\`(\`id\`) ON DELETE set null
);
CREATE UNIQUE INDEX \`idx_invitations_token_hash\` ON \`invitations\` (\`token_hash\`);
CREATE INDEX \`idx_invitations_clan\` ON \`invitations\` (\`clan_id\`);
CREATE TABLE \`instance_operators\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`username\` text NOT NULL,
  \`password_hash\` text NOT NULL,
  \`created_at\` text DEFAULT (datetime('now')) NOT NULL
);
CREATE UNIQUE INDEX \`instance_operators_username_unique\` ON \`instance_operators\` (\`username\`);
CREATE TABLE \`audit_entries\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`clan_id\` integer,
  \`actor_type\` text NOT NULL,
  \`actor_id\` integer,
  \`action\` text NOT NULL,
  \`target_type\` text,
  \`target_id\` integer,
  \`reason\` text,
  \`old_values\` text,
  \`new_values\` text,
  \`created_at\` text DEFAULT (datetime('now')) NOT NULL,
  FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE set null
);
CREATE INDEX \`idx_audit_entries_clan\` ON \`audit_entries\` (\`clan_id\`);
CREATE TABLE \`kiosk_devices\` (
  \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  \`clan_id\` integer NOT NULL,
  \`user_id\` integer NOT NULL,
  \`label\` text NOT NULL,
  \`status\` text DEFAULT 'pending' NOT NULL,
  \`token_hash\` text,
  \`expires_at\` text,
  \`paired_at\` text,
  \`revoked_at\` text,
  \`last_seen_at\` text,
  \`created_at\` text DEFAULT (datetime('now')) NOT NULL,
  FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE cascade,
  FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE cascade
);
CREATE INDEX \`idx_kiosk_devices_clan\` ON \`kiosk_devices\` (\`clan_id\`);
ALTER TABLE \`calendar_cache\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
DROP INDEX IF EXISTS \`idx_calendar_cache_conn_event\`;
CREATE UNIQUE INDEX \`idx_calendar_cache_clan_conn_event\` ON \`calendar_cache\` (\`clan_id\`,\`connection_id\`,\`event_id\`);
ALTER TABLE \`meal_plan\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
DROP INDEX IF EXISTS \`idx_meal_plan_date_slot\`;
CREATE UNIQUE INDEX \`idx_meal_plan_clan_date_slot\` ON \`meal_plan\` (\`clan_id\`,\`date\`,\`meal_slot\`);
ALTER TABLE \`member_roles\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
DROP INDEX IF EXISTS \`member_roles_name_unique\`;
CREATE UNIQUE INDEX \`idx_member_roles_clan_name\` ON \`member_roles\` (\`clan_id\`,\`name\`);
ALTER TABLE \`task_categories\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
DROP INDEX IF EXISTS \`task_categories_name_unique\`;
CREATE UNIQUE INDEX \`idx_task_categories_clan_name\` ON \`task_categories\` (\`clan_id\`,\`name\`);
ALTER TABLE \`task_occurrences\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
DROP INDEX IF EXISTS \`idx_task_occurrences_task_date\`;
CREATE UNIQUE INDEX \`idx_task_occurrences_clan_task_date\` ON \`task_occurrences\` (\`clan_id\`,\`task_id\`,\`occurrence_date\`);
ALTER TABLE \`calendar_connections\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
CREATE INDEX \`idx_calendar_connections_clan\` ON \`calendar_connections\` (\`clan_id\`);
ALTER TABLE \`holidays\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
CREATE INDEX \`idx_holidays_clan\` ON \`holidays\` (\`clan_id\`);
ALTER TABLE \`list_items\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
CREATE INDEX \`idx_list_items_clan\` ON \`list_items\` (\`clan_id\`);
ALTER TABLE \`lists\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
CREATE INDEX \`idx_lists_clan\` ON \`lists\` (\`clan_id\`);
ALTER TABLE \`tasks\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
CREATE INDEX \`idx_tasks_clan\` ON \`tasks\` (\`clan_id\`);
ALTER TABLE \`users\` ADD \`clan_id\` integer DEFAULT 1 NOT NULL REFERENCES clans(id);
CREATE INDEX \`idx_users_clan\` ON \`users\` (\`clan_id\`);
`;

interface Rebuild {
  table: string;
  columns: string[];
  ddl: string;
  indexes?: string[];
  globalUniqueColumn?: string;
}

const REBUILDS: Rebuild[] = [
  {
    table: "member_roles",
    columns: ["id", "clan_id", "name", "created_at"],
    globalUniqueColumn: "name",
    ddl: `CREATE TABLE \`__tenant_member_roles\` (
      \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
      \`clan_id\` integer DEFAULT 1 NOT NULL,
      \`name\` text NOT NULL,
      \`created_at\` text DEFAULT (datetime('now')) NOT NULL,
      FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE cascade
    )`,
    indexes: [
      "CREATE UNIQUE INDEX `idx_member_roles_clan_name` ON `member_roles` (`clan_id`,`name`)",
    ],
  },
  {
    table: "task_categories",
    columns: ["id", "clan_id", "name", "color", "is_default", "created_at"],
    globalUniqueColumn: "name",
    ddl: `CREATE TABLE \`__tenant_task_categories\` (
      \`id\` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
      \`clan_id\` integer DEFAULT 1 NOT NULL,
      \`name\` text NOT NULL,
      \`color\` text,
      \`is_default\` integer DEFAULT false NOT NULL,
      \`created_at\` text DEFAULT (datetime('now')) NOT NULL,
      FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE cascade
    )`,
    indexes: [
      "CREATE UNIQUE INDEX `idx_task_categories_clan_name` ON `task_categories` (`clan_id`,`name`)",
    ],
  },
  {
    table: "role_modules",
    columns: ["clan_id", "role_id", "name", "enabled", "caps"],
    ddl: `CREATE TABLE \`__tenant_role_modules\` (
      \`clan_id\` integer DEFAULT 1 NOT NULL,
      \`role_id\` integer NOT NULL,
      \`name\` text NOT NULL,
      \`enabled\` integer DEFAULT true NOT NULL,
      \`caps\` text,
      PRIMARY KEY(\`clan_id\`, \`role_id\`, \`name\`),
      FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE cascade,
      FOREIGN KEY (\`role_id\`) REFERENCES \`member_roles\`(\`id\`) ON DELETE cascade
    )`,
  },
  {
    table: "user_modules",
    columns: ["clan_id", "user_id", "name", "enabled"],
    ddl: `CREATE TABLE \`__tenant_user_modules\` (
      \`clan_id\` integer DEFAULT 1 NOT NULL,
      \`user_id\` integer NOT NULL,
      \`name\` text NOT NULL,
      \`enabled\` integer DEFAULT true NOT NULL,
      PRIMARY KEY(\`clan_id\`, \`user_id\`, \`name\`),
      FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE cascade,
      FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE cascade
    )`,
  },
  {
    table: "modules",
    columns: ["clan_id", "name", "enabled"],
    ddl: `CREATE TABLE \`__tenant_modules\` (
      \`clan_id\` integer DEFAULT 1 NOT NULL,
      \`name\` text NOT NULL,
      \`enabled\` integer DEFAULT true NOT NULL,
      PRIMARY KEY(\`clan_id\`, \`name\`),
      FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE cascade
    )`,
  },
  {
    table: "settings",
    columns: ["clan_id", "key", "value"],
    ddl: `CREATE TABLE \`__tenant_settings\` (
      \`clan_id\` integer DEFAULT 1 NOT NULL,
      \`key\` text NOT NULL,
      \`value\` text,
      PRIMARY KEY(\`clan_id\`, \`key\`),
      FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE cascade
    )`,
  },
  {
    table: "task_assignees",
    columns: ["clan_id", "task_id", "user_id"],
    ddl: `CREATE TABLE \`__tenant_task_assignees\` (
      \`clan_id\` integer DEFAULT 1 NOT NULL,
      \`task_id\` integer NOT NULL,
      \`user_id\` integer NOT NULL,
      PRIMARY KEY(\`clan_id\`, \`task_id\`, \`user_id\`),
      FOREIGN KEY (\`clan_id\`) REFERENCES \`clans\`(\`id\`) ON DELETE cascade,
      FOREIGN KEY (\`task_id\`) REFERENCES \`tasks\`(\`id\`) ON DELETE cascade,
      FOREIGN KEY (\`user_id\`) REFERENCES \`users\`(\`id\`) ON DELETE cascade
    )`,
    indexes: ["CREATE INDEX \`idx_task_assignees_user\` ON \`task_assignees\` (\`user_id\`)"],
  },
];

async function run(db: MigratableDatabase, sql: string, ...args: unknown[]): Promise<void> {
  const statement = db.prepare(sql) as { run(...params: unknown[]): unknown };
  await statement.run(...args);
}

async function tableInfo(db: MigratableDatabase, table: string): Promise<Array<{ name: string; pk: number }>> {
  const statement = db.prepare(`PRAGMA table_info(\`${table}\`)`) as { all(): unknown };
  const result = await statement.all();
  const rows = Array.isArray(result)
    ? result
    : (result as { results?: Array<{ name: string; pk: number }> }).results ?? [];
  return rows as Array<{ name: string; pk: number }>;
}

async function allRows(
  db: MigratableDatabase,
  sql: string,
  ...args: unknown[]
): Promise<Array<Record<string, unknown>>> {
  const statement = db.prepare(sql) as { all(...params: unknown[]): unknown | Promise<unknown> };
  const result = await statement.all(...args);
  return (Array.isArray(result)
    ? result
    : (result as { results?: Array<Record<string, unknown>> }).results ?? []) as Array<
    Record<string, unknown>
  >;
}

async function tableExists(db: MigratableDatabase, table: string): Promise<boolean> {
  const rows = await allRows(
    db,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    table
  );
  return rows.length > 0;
}

async function columnExists(db: MigratableDatabase, table: string, column: string): Promise<boolean> {
  const rows = await allRows(db, `PRAGMA table_info(\`${table}\`)`);
  return rows.some((row) => String(row.name) === column);
}

export async function preflightEmailIdentity(db: MigratableDatabase): Promise<void> {
  if (!(await tableExists(db, "users"))) return;
  if (!(await columnExists(db, "users", "email"))) return;
  const duplicates = await allRows(
    db,
    `SELECT lower(trim(email)) AS email, COUNT(*) AS count
       FROM users
      WHERE email IS NOT NULL AND trim(email) <> ''
      GROUP BY lower(trim(email))
      HAVING COUNT(*) > 1`
  );
  if (duplicates.length) {
    const emails = duplicates.map((row) => String(row.email)).join(", ");
    throw new Error(`Migration failed: duplicate login emails must be resolved: ${emails}`);
  }
  await run(db, `UPDATE \`users\` SET \`email\` = lower(trim(\`email\`)) WHERE \`email\` IS NOT NULL`);
}

async function migrateEmailIdentity(db: MigratableDatabase): Promise<void> {
  if (!(await tableExists(db, "users"))) return;
  if (!(await columnExists(db, "users", "email"))) return;

  const ownerRows = await allRows(
    db,
    `SELECT \`id\`, \`email\` FROM \`users\`
      WHERE \`clan_id\` = 1
      ORDER BY \`is_admin\` DESC, \`id\`
      LIMIT 1`
  );
  const owner = ownerRows[0];
  if (owner && !owner.email) {
    const configEmail = getConfig().defaultClan.adminEmail;
    const billingRows = await allRows(
      db,
      "SELECT `email` FROM `billing_identities` WHERE `clan_id` = 1"
    );
    const billingEmail =
      billingRows.length === 1 && typeof billingRows[0].email === "string"
        ? billingRows[0].email.trim().toLowerCase()
        : null;
    const candidate = configEmail || billingEmail;
    if (candidate) {
      const conflicts = await allRows(
        db,
        "SELECT `id` FROM `users` WHERE `email` = ? AND `id` <> ?",
        candidate,
        owner.id
      );
      if (!conflicts.length) {
        await run(
          db,
          `UPDATE \`users\`
              SET \`email\` = ?,
                  \`login_enabled\` = CASE WHEN \`password_hash\` IS NOT NULL THEN 1 ELSE 0 END
            WHERE \`id\` = ?`,
          candidate,
          owner.id
        );
      }
    }
  }

  await run(
    db,
    `UPDATE \`users\` SET \`login_enabled\` = 0
      WHERE \`email\` IS NULL OR trim(\`email\`) = ''`
  );
}

function toSqliteTimestamp(date: Date): string {
  return date.toISOString().replace("T", " ").slice(0, 19);
}

async function migrateOnboardingState(db: MigratableDatabase): Promise<void> {
  if (!(await tableExists(db, "clans"))) return;
  if (!(await tableExists(db, "billing_identities"))) return;
  if (!(await tableExists(db, "settings"))) return;
  if (!(await columnExists(db, "clans", "onboarding_completed_at"))) return;
  if (!(await columnExists(db, "settings", "clan_id"))) return;
  if (!(await columnExists(db, "settings", "key"))) return;
  if (!(await columnExists(db, "settings", "value"))) return;

  const markers = await allRows(
    db,
    "SELECT `value` FROM `settings` WHERE `clan_id` = 1 AND `key` = ?",
    ONBOARDING_BACKFILL_SETTING
  );
  if (markers.length) return;

  const now = toSqliteTimestamp(new Date());
  const trialEndsAt = toSqliteTimestamp(
    new Date(Date.now() + getConfig().trialDays * 24 * 60 * 60 * 1000)
  );
  await run(
    db,
    `UPDATE \`clans\`
        SET \`onboarding_completed_at\` = ?, \`updated_at\` = ?
      WHERE \`onboarding_completed_at\` IS NULL`,
    now,
    now
  );
  await run(
    db,
    `UPDATE \`billing_identities\`
        SET \`verified_at\` = ?,
            \`trial_started_at\` = COALESCE(\`trial_started_at\`, ?),
            \`trial_ends_at\` = COALESCE(\`trial_ends_at\`, ?)
      WHERE \`verified_at\` IS NULL`,
    now,
    now,
    trialEndsAt
  );
  await run(
    db,
    `INSERT OR REPLACE INTO \`settings\` (\`clan_id\`, \`key\`, \`value\`) VALUES (1, ?, ?)`,
    ONBOARDING_BACKFILL_SETTING,
    now
  );
}

async function hasSingleColumnUniqueIndex(
  db: MigratableDatabase,
  table: string,
  column: string
): Promise<boolean> {
  for (const idx of await allRows(db, `PRAGMA index_list(\`${table}\`)`)) {
    if (!idx.unique) continue;
    const name = String(idx.name ?? "");
    if (!name || name.includes("clan")) continue;
    const info = await allRows(db, `PRAGMA index_info(\`${name}\`)`);
    if (info.length === 1 && info[0].name === column) return true;
  }
  return false;
}

async function shouldRebuild(
  db: MigratableDatabase,
  spec: Rebuild
): Promise<boolean> {
  if (spec.globalUniqueColumn) {
    return hasSingleColumnUniqueIndex(db, spec.table, spec.globalUniqueColumn);
  }
  const info = await tableInfo(db, spec.table);
  if (info.length === 0) return false;
  const clanColumn = info.find((c) => c.name === "clan_id");
  return !clanColumn || Number(clanColumn.pk) === 0;
}

async function rebuild(db: MigratableDatabase, spec: Rebuild, hasClanColumn: boolean): Promise<void> {
  const temp = `__tenant_${spec.table}`;
  await run(db, `DROP TABLE IF EXISTS \`${temp}\``);
  await run(db, spec.ddl);
  const expressions = spec.columns.map((column) =>
    column === "clan_id" && !hasClanColumn ? "1" : `\`${column}\``
  );
  await run(
    db,
    `INSERT OR REPLACE INTO \`${temp}\` (${spec.columns.map((c) => `\`${c}\``).join(", ")}) ` +
      `SELECT ${expressions.join(", ")} FROM \`${spec.table}\``
  );
  await run(db, `DROP TABLE \`${spec.table}\``);
  await run(db, `ALTER TABLE \`${temp}\` RENAME TO \`${spec.table}\``);
  for (const index of spec.indexes ?? []) await run(db, index);
}

export async function ensureTenantSchema(db: MigratableDatabase): Promise<void> {
  await applyMigrationStatements(db, migrationStatementsFromText(TENANT_TABLE_SQL), {
    idempotent: true,
  });
  await preflightEmailIdentity(db);
  await migrateEmailIdentity(db);

  const config = getConfig();
  // Placeholder name only for a brand-new install; the clan's displayed name
  // is set by an admin in Basic Settings and is never overwritten at boot.
  await run(
    db,
    `INSERT OR IGNORE INTO \`clans\` (
       \`id\`, \`name\`, \`operational_status\`, \`billing_status\`,
       \`operational_status_changed_at\`, \`billing_status_changed_at\`, \`created_at\`, \`updated_at\`
     )
     VALUES (1, 'My Clan', 'active', 'active', datetime('now'), datetime('now'), datetime('now'), datetime('now'))`
  );
  await run(
    db,
    `INSERT OR IGNORE INTO \`pricing_config\` (\`id\`) VALUES (1)`
  );
  await run(
    db,
    `UPDATE \`pricing_config\` SET
      \`trial_days\` = ?, \`member_quota\` = ?, \`calendar_quota\` = ?, \`upload_byte_quota\` = ?,
      \`updated_at\` = datetime('now')
     WHERE \`id\` = 1`,
    config.trialDays,
    config.quotas.members,
    config.quotas.calendars,
     config.quotas.uploadBytes
  );

  await run(db, "PRAGMA foreign_keys = OFF");
  try {
    for (const spec of REBUILDS) {
      if (!(await shouldRebuild(db, spec))) continue;
      await rebuild(db, spec, await tableHasColumn(db, spec.table, "clan_id"));
    }
  } finally {
    await run(db, "PRAGMA foreign_keys = ON");
  }

  for (const table of [
    "users",
    "member_roles",
    "role_modules",
    "modules",
    "settings",
    "user_modules",
    "task_categories",
    "tasks",
    "task_assignees",
    "task_occurrences",
    "holidays",
    "lists",
    "list_items",
    "meal_plan",
    "calendar_connections",
    "calendar_cache",
  ]) {
    await run(db, `UPDATE \`${table}\` SET \`clan_id\` = 1 WHERE \`clan_id\` IS NULL`);
  }
  await migrateOnboardingState(db);
  await migrateLegacyClanName(db);
}

// Admin -> Basic Settings used to store the clan name in a per-clan
// `family_name` setting, separate from `clans.name`. Copy any non-empty value
// into the clan row, then drop the setting so this never runs twice for the
// same value and can never overwrite a later rename.
async function migrateLegacyClanName(db: MigratableDatabase): Promise<void> {
  await run(
    db,
    `UPDATE \`clans\`
        SET \`name\` = substr(trim((
              SELECT \`value\` FROM \`settings\`
               WHERE \`settings\`.\`clan_id\` = \`clans\`.\`id\` AND \`settings\`.\`key\` = 'family_name'
            )), 1, 80),
            \`updated_at\` = datetime('now')
      WHERE EXISTS (
        SELECT 1 FROM \`settings\`
         WHERE \`settings\`.\`clan_id\` = \`clans\`.\`id\`
           AND \`settings\`.\`key\` = 'family_name'
           AND trim(coalesce(\`settings\`.\`value\`, '')) <> ''
      )`
  );
  await run(db, `DELETE FROM \`settings\` WHERE \`key\` = 'family_name'`);
}
