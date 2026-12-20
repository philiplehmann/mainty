import { type SQL, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { featureValues } from "../../shared/features";
import {
  absenceStatusValues,
  absenceTypeValues,
  expenseRequestKindValues,
  expenseRequestStatusValues,
  expenseStatusValues,
  fileKindValues,
  holidayProviderValues,
  issueProviderValues,
  orgRoleValues,
} from "../../shared/types";
import { authUser } from "./auth-schema";

export const absenceType = pgEnum("absence_type", absenceTypeValues);
export const absenceStatus = pgEnum("absence_status", absenceStatusValues);
export const assignmentMode = pgEnum("assignment_mode", ["fixed", "rotation"]);
export const rotationCycle = pgEnum("rotation_cycle", ["week", "occurrence"]);
export const orgRole = pgEnum("org_role", orgRoleValues);
export const expenseStatus = pgEnum("expense_status", expenseStatusValues);
export const expenseRequestKind = pgEnum(
  "expense_request_kind",
  expenseRequestKindValues,
);
export const expenseRequestStatus = pgEnum(
  "expense_request_status",
  expenseRequestStatusValues,
);
export const issueProvider = pgEnum("issue_provider", issueProviderValues);
export const fileKind = pgEnum("file_kind", fileKindValues);
export const holidayProvider = pgEnum(
  "holiday_provider",
  holidayProviderValues,
);

/** Non-empty, no surrounding whitespace, at most `max` characters. */
function trimmedText(column: AnyPgColumn, max: number): SQL {
  return sql`${column} = btrim(${column}) AND char_length(${column}) BETWEEN 1 AND ${sql.raw(String(max))}`;
}

/** A one-dimensional set of Monday-based weekday indexes (duplicates are rejected by the app). */
function weekdaySet(column: AnyPgColumn, allowEmpty: boolean): SQL {
  const values = sql`array_ndims(${column}) = 1 AND cardinality(${column}) <= 7 AND ${column} <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]`;
  return allowEmpty
    ? sql`cardinality(${column}) = 0 OR (${values})`
    : sql`cardinality(${column}) >= 1 AND ${values}`;
}

/** Both times or neither; a window must end after it starts. */
function timeWindow(start: AnyPgColumn, end: AnyPgColumn): SQL {
  return sql`(${start} IS NULL AND ${end} IS NULL) OR (${start} IS NOT NULL AND ${end} IS NOT NULL AND ${start} < ${end})`;
}

/** A set of feature names (see `src/shared/features.ts`); duplicates are rejected by the app. */
function featureSet(column: AnyPgColumn): SQL {
  return sql`array_ndims(${column}) IS NULL OR (array_ndims(${column}) = 1 AND ${column} <@ ARRAY[${sql.raw(featureValues.map((feature) => `'${feature}'`).join(", "))}]::text[])`;
}

/** A tenant: every plan record belongs to exactly one organization. */
export const organizations = pgTable(
  "organizations",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    /** Unique address used in browser and API URLs; see `src/slug.ts`. */
    slug: text("slug").notNull(),
    /** Optimistic-concurrency counter for the organization's plan. */
    revision: integer("revision").notNull().default(0),
    /**
     * OIDC group whose members own the organization. When set, roles follow the
     * identity provider's groups and can't be changed in the app.
     */
    oidcOwnerGroup: text("oidc_owner_group"),
    /** OIDC group whose members administer the organization (needs an owner group). */
    oidcAdminGroup: text("oidc_admin_group"),
    /** The features members see unless their own overrides say otherwise. */
    features: text("features")
      .array()
      .notNull()
      .default(
        sql`ARRAY[${sql.raw(featureValues.map((feature) => `'${feature}'`).join(", "))}]::text[]`,
      ),
    logoFileId: text("logo_file_id").references((): AnyPgColumn => files.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check("organizations_id", trimmedText(table.id, 120)),
    check("organizations_name", trimmedText(table.name, 100)),
    uniqueIndex("organizations_slug_unique").on(table.slug),
    check(
      "organizations_slug",
      sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(${table.slug}) <= 60`,
    ),
    check("organizations_revision", sql`${table.revision} >= 0`),
    check(
      "organizations_oidc_owner_group",
      sql`${table.oidcOwnerGroup} IS NULL OR (${trimmedText(table.oidcOwnerGroup, 200)})`,
    ),
    check(
      "organizations_oidc_admin_group",
      sql`${table.oidcAdminGroup} IS NULL OR (${table.oidcOwnerGroup} IS NOT NULL AND ${trimmedText(table.oidcAdminGroup, 200)})`,
    ),
    check("organizations_features", featureSet(table.features)),
  ],
);

function organizationId() {
  return text("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" });
}

/**
 * The groups each user's identity provider reported at their latest sign-in,
 * used to apply an organization's group-to-role mapping.
 */
export const userOidcGroups = pgTable(
  "user_oidc_groups",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => authUser.id, { onDelete: "cascade" }),
    groups: text("groups").array().notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "user_oidc_groups_groups",
      sql`array_ndims(${table.groups}) IS NULL OR array_ndims(${table.groups}) = 1`,
    ),
  ],
);

export const teamMembers = pgTable(
  "team_members",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    name: text("name").notNull(),
    email: text("email"),
    userId: text("user_id").references(() => authUser.id, {
      onDelete: "set null",
    }),
    role: orgRole("role").notNull().default("member"),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Contracted weekly working hours. */
    weeklyHours: numeric("weekly_hours", {
      precision: 5,
      scale: 2,
      mode: "number",
    }),
    /** Holiday entitlement per calendar year, in working days. */
    vacationDays: numeric("vacation_days", {
      precision: 5,
      scale: 2,
      mode: "number",
    }),
    /** Features this person has although the organization has them off. */
    enabledFeatures: text("enabled_features")
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    /** Features this person doesn't have although the organization has them on. */
    disabledFeatures: text("disabled_features")
      .array()
      .notNull()
      .default(sql`ARRAY[]::text[]`),
    /** Uploaded photo; without one, the client shows the Gravatar for the email. */
    avatarFileId: text("avatar_file_id").references(
      (): AnyPgColumn => files.id,
      { onDelete: "set null" },
    ),
    /** Whose public holidays are this person's days off. */
    holidayCalendarId: text("holiday_calendar_id").references(
      (): AnyPgColumn => holidayCalendars.id,
      { onDelete: "set null" },
    ),
  },
  (table) => [
    index("team_members_holiday_calendar_idx").on(table.holidayCalendarId),
    uniqueIndex("team_members_org_user_unique").on(
      table.organizationId,
      table.userId,
    ),
    uniqueIndex("team_members_org_email_lower_unique").on(
      table.organizationId,
      sql`lower(${table.email})`,
    ),
    index("team_members_user_idx").on(table.userId),
    check("team_members_id", trimmedText(table.id, 120)),
    check("team_members_name", trimmedText(table.name, 80)),
    check(
      "team_members_email",
      sql`${table.email} IS NULL OR (${table.email} = lower(btrim(${table.email})) AND ${table.email} ~ '^[^[:space:]@]+@[^[:space:]@]+\\.[^[:space:]@]+$')`,
    ),
    check("team_members_sort_order", sql`${table.sortOrder} >= 0`),
    check(
      "team_members_weekly_hours",
      sql`${table.weeklyHours} IS NULL OR ${table.weeklyHours} BETWEEN 0 AND 100`,
    ),
    check(
      "team_members_vacation_days",
      sql`${table.vacationDays} IS NULL OR ${table.vacationDays} BETWEEN 0 AND 365`,
    ),
    check(
      "team_members_linked_email",
      sql`${table.userId} IS NULL OR ${table.email} IS NOT NULL`,
    ),
    check("team_members_enabled_features", featureSet(table.enabledFeatures)),
    check("team_members_disabled_features", featureSet(table.disabledFeatures)),
    check(
      "team_members_feature_overrides",
      sql`NOT (${table.enabledFeatures} && ${table.disabledFeatures})`,
    ),
    check(
      "team_members_owner_linked",
      sql`${table.role} <> 'owner' OR (${table.userId} IS NOT NULL AND ${table.active})`,
    ),
  ],
);

/**
 * Every uploaded file, whatever links to it (logos, photos, receipts). The
 * object itself is in S3-compatible storage under `key`; see `src/server/files.ts`.
 */
export const files = pgTable(
  "files",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    /** Object storage key; unique so each object has exactly one record. */
    key: text("key").notNull(),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    /** Its formats, size limit and who may download it; see `src/server/files.ts`. */
    kind: fileKind("kind").notNull(),
    /** The member the file belongs to, e.g. the submitter of a receipt. */
    memberId: text("member_id").references((): AnyPgColumn => teamMembers.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("files_key_unique").on(table.key),
    index("files_org_idx").on(table.organizationId),
    check("files_id", trimmedText(table.id, 120)),
    // S3 keys may be up to 1024 bytes; receipt keys from before this table
    // include client-chosen expense IDs and can be long.
    check("files_key", trimmedText(table.key, 1024)),
    check("files_name", trimmedText(table.name, 200)),
    check("files_content_type", trimmedText(table.contentType, 100)),
    check("files_size", sql`${table.size} > 0`),
  ],
);

export const taskGroups = pgTable(
  "task_groups",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    name: text("name").notNull(),
    policyMode: assignmentMode("policy_mode").notNull(),
    rotationCycle: rotationCycle("rotation_cycle").notNull(),
    anchorDate: date("anchor_date", { mode: "string" }).notNull(),
  },
  (table) => [
    index("task_groups_org_idx").on(table.organizationId),
    check("task_groups_id", trimmedText(table.id, 120)),
    check("task_groups_name", trimmedText(table.name, 100)),
  ],
);

/** Ordered group roster; a person may belong to several groups. */
export const taskGroupMembers = pgTable(
  "task_group_members",
  {
    groupId: text("group_id")
      .notNull()
      .references(() => taskGroups.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => teamMembers.id),
    position: smallint("position").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.groupId, table.memberId] }),
    unique("task_group_members_position").on(table.groupId, table.position),
    index("task_group_members_member_idx").on(table.memberId),
    check("task_group_members_position_range", sql`${table.position} >= 0`),
  ],
);

export const tasks = pgTable(
  "maintenance_tasks",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    groupId: text("group_id").references(() => taskGroups.id, {
      onDelete: "restrict",
    }),
    policyMode: assignmentMode("policy_mode"),
    policyRotationCycle: rotationCycle("policy_rotation_cycle"),
    policyAnchorDate: date("policy_anchor_date", { mode: "string" }),
    weekdays: smallint("weekdays").array().notNull(),
    intervalWeeks: smallint("interval_weeks").notNull().default(1),
    startDate: date("start_date", { mode: "string" }).notNull(),
    time: time("time_of_day"),
  },
  (table) => [
    index("maintenance_tasks_org_idx").on(table.organizationId),
    index("maintenance_tasks_group_idx").on(table.groupId),
    check("maintenance_tasks_id", trimmedText(table.id, 120)),
    check("maintenance_tasks_title", trimmedText(table.title, 160)),
    check(
      "maintenance_tasks_description",
      sql`${table.description} = btrim(${table.description}) AND char_length(${table.description}) <= 1000`,
    ),
    check("maintenance_tasks_weekdays", weekdaySet(table.weekdays, true)),
    check(
      "maintenance_tasks_interval_weeks",
      sql`${table.intervalWeeks} BETWEEN 1 AND 52`,
    ),
    check(
      "maintenance_tasks_time_of_day",
      sql`${table.time} IS NULL OR ${table.time} < '24:00'`,
    ),
    // Grouped tasks inherit the group's policy; standalone tasks carry a complete one.
    check(
      "maintenance_tasks_policy",
      sql`(${table.groupId} IS NOT NULL AND ${table.policyMode} IS NULL AND ${table.policyRotationCycle} IS NULL AND ${table.policyAnchorDate} IS NULL) OR (${table.groupId} IS NULL AND ${table.policyMode} IS NOT NULL AND ${table.policyRotationCycle} IS NOT NULL AND ${table.policyAnchorDate} IS NOT NULL)`,
    ),
  ],
);

/** Ordered roster for a standalone task's own assignment policy. */
export const taskPolicyMembers = pgTable(
  "task_policy_members",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => teamMembers.id),
    position: smallint("position").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.memberId] }),
    unique("task_policy_members_position").on(table.taskId, table.position),
    check("task_policy_members_position_range", sql`${table.position} >= 0`),
  ],
);

export const absences = pgTable(
  "absences",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    memberId: text("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "cascade" }),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }).notNull(),
    type: absenceType("type").notNull().default("other"),
    /** Free-text note; the column keeps its original name. */
    note: text("reason").notNull().default(""),
    /** Both null for whole days; otherwise the hours off on each date in the range. */
    startTime: time("start_time"),
    endTime: time("end_time"),
    status: absenceStatus("status").notNull().default("pending"),
    reviewedBy: text("reviewed_by").references(() => teamMembers.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    /** When the absence last became (or changed as) a pending request; drives approval notifications. */
    requestedAt: timestamp("requested_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("absences_org_idx").on(table.organizationId),
    index("absences_org_status_idx").on(table.organizationId, table.status),
    index("absences_member_date_idx").on(
      table.memberId,
      table.startDate,
      table.endDate,
    ),
    check("absences_id", trimmedText(table.id, 120)),
    check("absences_date_range", sql`${table.endDate} >= ${table.startDate}`),
    check("absences_time_window", timeWindow(table.startTime, table.endTime)),
    check(
      "absences_note",
      sql`${table.note} = btrim(${table.note}) AND char_length(${table.note}) <= 180`,
    ),
  ],
);

/** Conversation about one absence between its owner and the administrators. */
export const absenceMessages = pgTable(
  "absence_messages",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    absenceId: text("absence_id")
      .notNull()
      .references(() => absences.id, { onDelete: "cascade" }),
    authorMemberId: text("author_member_id").references(() => teamMembers.id, {
      onDelete: "set null",
    }),
    /** Kept so the message stays attributed after the author leaves. */
    authorName: text("author_name").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("absence_messages_absence_idx").on(table.absenceId, table.createdAt),
    index("absence_messages_org_idx").on(table.organizationId),
    check("absence_messages_id", trimmedText(table.id, 120)),
    check("absence_messages_body", trimmedText(table.body, 1000)),
  ],
);

/** Per-occurrence completion and assignee override for one task on one date. */
export const occurrenceRecords = pgTable(
  "occurrence_records",
  {
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    date: date("occurrence_date", { mode: "string" }).notNull(),
    completed: boolean("completed").notNull().default(false),
    assigneeOverrideId: text("assignee_override_id").references(
      () => teamMembers.id,
      { onDelete: "set null" },
    ),
  },
  (table) => [primaryKey({ columns: [table.taskId, table.date] })],
);

/** Repeating working patterns; null start and end times mean the whole day. */
export const workRules = pgTable(
  "work_rules",
  {
    memberId: text("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    sortOrder: smallint("sort_order").notNull(),
    weekdays: smallint("weekdays").array().notNull(),
    startTime: time("start_time"),
    endTime: time("end_time"),
    intervalWeeks: smallint("interval_weeks").notNull().default(1),
    startDate: date("start_date", { mode: "string" }).notNull(),
    endDate: date("end_date", { mode: "string" }),
  },
  (table) => [
    primaryKey({ columns: [table.memberId, table.id] }),
    unique("work_rules_sort_order").on(table.memberId, table.sortOrder),
    check("work_rules_id", trimmedText(table.id, 120)),
    check(
      "work_rules_sort_order_range",
      sql`${table.sortOrder} BETWEEN 0 AND 19`,
    ),
    check("work_rules_weekdays", weekdaySet(table.weekdays, false)),
    check(
      "work_rules_interval_weeks",
      sql`${table.intervalWeeks} BETWEEN 1 AND 52`,
    ),
    check("work_rules_time_window", timeWindow(table.startTime, table.endTime)),
    check(
      "work_rules_date_range",
      sql`${table.endDate} IS NULL OR ${table.endDate} >= ${table.startDate}`,
    ),
  ],
);

/** Single-date calendar entries that replace the working patterns. */
export const workExceptions = pgTable(
  "work_exceptions",
  {
    memberId: text("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    working: boolean("working").notNull(),
    startTime: time("start_time"),
    endTime: time("end_time"),
  },
  (table) => [
    primaryKey({ columns: [table.memberId, table.date] }),
    check(
      "work_exceptions_time_window",
      sql`(${timeWindow(table.startTime, table.endTime)}) AND (${table.working} OR ${table.startTime} IS NULL)`,
    ),
  ],
);

/** Teams decide whose absences appear in each member's calendar feed. */
export const teams = pgTable(
  "teams",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    name: text("name").notNull(),
    shareAbsences: boolean("share_absences").notNull().default(true),
  },
  (table) => [
    index("teams_org_idx").on(table.organizationId),
    check("teams_id", trimmedText(table.id, 120)),
    check("teams_name", trimmedText(table.name, 100)),
  ],
);

export const teamMemberships = pgTable(
  "team_memberships",
  {
    teamId: text("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    memberId: text("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.teamId, table.memberId] }),
    index("team_memberships_member_idx").on(table.memberId),
  ],
);

/**
 * A region's public holidays (e.g. a canton or a city), optionally imported
 * from a source (see `src/server/holiday-sources.ts`). The source is all or
 * nothing.
 */
export const holidayCalendars = pgTable(
  "holiday_calendars",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    name: text("name").notNull(),
    provider: holidayProvider("provider"),
    country: text("country"),
    region: text("region"),
  },
  (table) => [
    uniqueIndex("holiday_calendars_org_name_lower_unique").on(
      table.organizationId,
      sql`lower(${table.name})`,
    ),
    check("holiday_calendars_id", trimmedText(table.id, 120)),
    check("holiday_calendars_name", trimmedText(table.name, 80)),
    check(
      "holiday_calendars_source",
      sql`(${table.provider} IS NULL AND ${table.country} IS NULL AND ${table.region} IS NULL) OR (${table.provider} IS NOT NULL AND ${table.country} ~ '^[A-Z]{2}$' AND (${table.region} IS NULL OR ${table.region} ~ '^[A-Za-z0-9-]{1,40}$'))`,
    ),
  ],
);

/** One day off per date and calendar. */
export const publicHolidays = pgTable(
  "public_holidays",
  {
    calendarId: text("calendar_id")
      .notNull()
      .references(() => holidayCalendars.id, { onDelete: "cascade" }),
    date: date("date", { mode: "string" }).notNull(),
    name: text("name").notNull(),
    /** Added by hand rather than taken from the source. */
    custom: boolean("custom").notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.calendarId, table.date] }),
    check("public_holidays_name", trimmedText(table.name, 100)),
  ],
);

/** Secret calendar subscription tokens; never part of the shared plan state. */
export const calendarFeeds = pgTable("calendar_feeds", {
  memberId: text("member_id")
    .primaryKey()
    .references(() => teamMembers.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Trimmed text that may be empty, at most `max` characters. */
function optionalText(column: AnyPgColumn, max: number): SQL {
  return sql`${column} = btrim(${column}) AND char_length(${column}) <= ${sql.raw(String(max))}`;
}

/**
 * Work that time is booked to. Projects with time are archived rather than
 * deleted. The issue source (see `src/shared/issues.ts`) is all or nothing; a
 * Jira source needs the site's origin.
 */
export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    name: text("name").notNull(),
    client: text("client").notNull().default(""),
    description: text("description").notNull().default(""),
    archived: boolean("archived").notNull().default(false),
    autoImport: boolean("auto_import").notNull().default(false),
    logWork: boolean("log_work").notNull().default(false),
    issueProvider: issueProvider("issue_provider"),
    issueProject: text("issue_project"),
    issueBaseUrl: text("issue_base_url"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("projects_org_idx").on(table.organizationId),
    uniqueIndex("projects_org_name_lower_unique").on(
      table.organizationId,
      sql`lower(${table.name})`,
    ),
    check("projects_id", trimmedText(table.id, 120)),
    check("projects_name", trimmedText(table.name, 100)),
    check("projects_client", optionalText(table.client, 100)),
    check("projects_description", optionalText(table.description, 1000)),
    check(
      "projects_issue_source",
      sql`(${table.issueProvider} IS NULL AND ${table.issueProject} IS NULL AND ${table.issueBaseUrl} IS NULL) OR (${table.issueProvider} = 'github' AND ${table.issueProject} IS NOT NULL AND ${table.issueBaseUrl} IS NULL) OR (${table.issueProvider} = 'jira' AND ${table.issueProject} IS NOT NULL AND ${table.issueBaseUrl} ~ '^https://')`,
    ),
  ],
);

/** A piece of work inside a project, optionally linked to an external issue. */
export const projectTasks = pgTable(
  "project_tasks",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    name: text("name").notNull(),
    done: boolean("done").notNull().default(false),
    issueProvider: issueProvider("issue_provider"),
    issueKey: text("issue_key"),
    issueUrl: text("issue_url"),
    issueStatus: text("issue_status").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("project_tasks_project_idx").on(table.projectId),
    index("project_tasks_org_idx").on(table.organizationId),
    // One task per issue in a project, so time for an issue isn't split.
    uniqueIndex("project_tasks_project_issue_unique")
      .on(table.projectId, table.issueProvider, table.issueKey)
      .where(sql`${table.issueKey} IS NOT NULL`),
    check("project_tasks_id", trimmedText(table.id, 120)),
    check("project_tasks_name", trimmedText(table.name, 200)),
    check(
      "project_tasks_issue",
      sql`(${table.issueProvider} IS NULL AND ${table.issueKey} IS NULL AND ${table.issueUrl} IS NULL) OR (${table.issueProvider} IS NOT NULL AND ${table.issueKey} IS NOT NULL AND ${table.issueUrl} ~ '^https://')`,
    ),
  ],
);

/**
 * An organization's GitHub or Jira connection. `secret` is the API token,
 * encrypted with `src/server/integrations/secrets.ts`; `webhookSecret` signs
 * the tracker's webhook deliveries.
 */
export const integrations = pgTable(
  "integrations",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    provider: issueProvider("provider").notNull(),
    baseUrl: text("base_url"),
    email: text("email"),
    account: text("account").notNull(),
    secret: text("secret").notNull(),
    webhookSecret: text("webhook_secret").notNull(),
    timeZone: text("time_zone").notNull().default("UTC"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("integrations_org_provider_unique").on(
      table.organizationId,
      table.provider,
    ),
    check("integrations_id", trimmedText(table.id, 120)),
    check(
      "integrations_jira_site",
      sql`(${table.provider} = 'github' AND ${table.baseUrl} IS NULL AND ${table.email} IS NULL) OR (${table.provider} = 'jira' AND ${table.baseUrl} ~ '^https://' AND ${table.email} IS NOT NULL)`,
    ),
  ],
);

/**
 * Webhook deliveries a connection already applied, by SHA-256 of the signed
 * body, so a captured delivery can't be replayed. Rows older than the replay
 * window are pruned; older deliveries are refused by their own timestamps.
 */
export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    integrationId: text("integration_id")
      .notNull()
      .references(() => integrations.id, { onDelete: "cascade" }),
    digest: text("digest").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.integrationId, table.digest] }),
    index("webhook_deliveries_received_at").on(table.receivedAt),
  ],
);

/**
 * Tracked working time in calendar-local time. A null end time means the timer
 * is still running; each member has at most one running entry.
 */
export const timeEntries = pgTable(
  "time_entries",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    // Restrict: deactivate people with a timesheet instead of deleting them.
    memberId: text("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "restrict" }),
    date: date("date", { mode: "string" }).notNull(),
    startTime: time("start_time").notNull(),
    endTime: time("end_time"),
    comment: text("comment").notNull().default(""),
    // Projects and tasks with time can't be deleted; archive them instead.
    projectId: text("project_id").references(() => projects.id),
    taskId: text("task_id").references(() => projectTasks.id),
    /** The Jira issue and worklog this entry was logged as; see `src/server/integrations/worklogs.ts`. */
    worklogIssueKey: text("worklog_issue_key"),
    worklogId: text("worklog_id"),
    worklogError: text("worklog_error"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("time_entries_org_date_idx").on(table.organizationId, table.date),
    index("time_entries_member_date_idx").on(table.memberId, table.date),
    uniqueIndex("time_entries_one_running")
      .on(table.memberId)
      .where(sql`${table.endTime} IS NULL`),
    check("time_entries_id", trimmedText(table.id, 120)),
    check(
      "time_entries_window",
      sql`${table.endTime} IS NULL OR ${table.startTime} < ${table.endTime}`,
    ),
    index("time_entries_project_idx").on(table.projectId),
    index("time_entries_task_idx").on(table.taskId),
    check(
      "time_entries_task_needs_project",
      sql`${table.taskId} IS NULL OR ${table.projectId} IS NOT NULL`,
    ),
    check(
      "time_entries_comment",
      sql`${table.comment} = btrim(${table.comment}) AND char_length(${table.comment}) <= 500`,
    ),
  ],
);

/** Out-of-pocket expenses with an optional receipt file. */
export const expenses = pgTable(
  "expenses",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    memberId: text("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "restrict" }),
    date: date("date", { mode: "string" }).notNull(),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull().default("CHF"),
    comment: text("comment").notNull(),
    status: expenseStatus("status").notNull().default("pending"),
    reviewNote: text("review_note").notNull().default(""),
    reviewedBy: text("reviewed_by").references(() => teamMembers.id, {
      onDelete: "set null",
    }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    receiptFileId: text("receipt_file_id").references(
      (): AnyPgColumn => files.id,
      { onDelete: "set null" },
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** When the expense was last submitted for review; drives approval notifications. */
    submittedAt: timestamp("submitted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("expenses_org_date_idx").on(table.organizationId, table.date),
    index("expenses_org_status_idx").on(table.organizationId, table.status),
    index("expenses_member_idx").on(table.memberId),
    check("expenses_id", trimmedText(table.id, 120)),
    check("expenses_amount", sql`${table.amountCents} BETWEEN 1 AND 100000000`),
    check("expenses_currency", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check("expenses_comment", trimmedText(table.comment, 500)),
    check(
      "expenses_review_note",
      sql`${table.reviewNote} = btrim(${table.reviewNote}) AND char_length(${table.reviewNote}) <= 500`,
    ),
  ],
);

/**
 * A team member's request to remove an approved expense or lower a reimbursed
 * one. It keeps what the expense looked like, since accepting a removal of an
 * unpaid expense deletes it.
 */
export const expenseChangeRequests = pgTable(
  "expense_change_requests",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    expenseId: text("expense_id").references(() => expenses.id, {
      onDelete: "set null",
    }),
    memberId: text("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "cascade" }),
    kind: expenseRequestKind("kind").notNull(),
    /** The amount asked for, for `reduce`. */
    amountCents: integer("amount_cents"),
    reason: text("reason").notNull(),
    status: expenseRequestStatus("status").notNull().default("pending"),
    decisionNote: text("decision_note").notNull().default(""),
    decidedBy: text("decided_by").references(() => teamMembers.id, {
      onDelete: "set null",
    }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expenseDate: date("expense_date", { mode: "string" }).notNull(),
    expenseAmountCents: integer("expense_amount_cents").notNull(),
    currency: text("currency").notNull(),
    comment: text("comment").notNull(),
  },
  (table) => [
    index("expense_change_requests_org_status_idx").on(
      table.organizationId,
      table.status,
    ),
    uniqueIndex("expense_change_requests_one_pending")
      .on(table.expenseId)
      .where(sql`${table.status} = 'pending'`),
    check("expense_change_requests_id", trimmedText(table.id, 120)),
    check("expense_change_requests_reason", trimmedText(table.reason, 500)),
    check(
      "expense_change_requests_amount",
      sql`(${table.kind} = 'remove' AND ${table.amountCents} IS NULL) OR (${table.kind} = 'reduce' AND ${table.amountCents} BETWEEN 0 AND 100000000)`,
    ),
    check(
      "expense_change_requests_decision_note",
      sql`${table.decisionNote} = btrim(${table.decisionNote}) AND char_length(${table.decisionNote}) <= 500`,
    ),
  ],
);

/** Money owed back on a reimbursed expense; see `ExpenseRepayment`. */
export const expenseRepayments = pgTable(
  "expense_repayments",
  {
    id: text("id").primaryKey(),
    organizationId: organizationId(),
    // Checked at the end of the statement, so deleting the organization
    // removes these together with the expense and the person.
    expenseId: text("expense_id")
      .notNull()
      .references(() => expenses.id, { onDelete: "no action" }),
    memberId: text("member_id")
      .notNull()
      .references(() => teamMembers.id, { onDelete: "no action" }),
    requestId: text("request_id").references(() => expenseChangeRequests.id, {
      onDelete: "set null",
    }),
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency").notNull(),
    reason: text("reason").notNull(),
    settledCents: integer("settled_cents").notNull().default(0),
    repaidBy: text("repaid_by").references(() => teamMembers.id, {
      onDelete: "set null",
    }),
    repaidAt: timestamp("repaid_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("expense_repayments_org_member_idx").on(
      table.organizationId,
      table.memberId,
    ),
    index("expense_repayments_expense_idx").on(table.expenseId),
    check(
      "expense_repayments_amount",
      sql`${table.amountCents} BETWEEN 1 AND 100000000`,
    ),
    check(
      "expense_repayments_settled",
      sql`${table.settledCents} BETWEEN 0 AND ${table.amountCents}`,
    ),
    check("expense_repayments_currency", sql`${table.currency} ~ '^[A-Z]{3}$'`),
  ],
);

/** When a roster entry last opened their notifications; newer items count as unread. */
export const notificationReads = pgTable("notification_reads", {
  memberId: text("member_id")
    .primaryKey()
    .references(() => teamMembers.id, { onDelete: "cascade" }),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull(),
});

/** Where a member's reimbursements are paid; one row per roster entry. */
export const memberPaymentDetails = pgTable(
  "member_payment_details",
  {
    memberId: text("member_id")
      .primaryKey()
      .references(() => teamMembers.id, { onDelete: "cascade" }),
    organizationId: organizationId(),
    iban: text("iban").notNull(),
    bic: text("bic"),
    street: text("street"),
    postalCode: text("postal_code"),
    town: text("town").notNull(),
    country: text("country").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("member_payment_details_org_idx").on(table.organizationId),
    check(
      "member_payment_details_iban",
      sql`${table.iban} ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'`,
    ),
    check(
      "member_payment_details_bic",
      sql`${table.bic} IS NULL OR ${table.bic} ~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$'`,
    ),
    check(
      "member_payment_details_street",
      sql`${table.street} IS NULL OR (${trimmedText(table.street, 70)})`,
    ),
    check(
      "member_payment_details_postal_code",
      sql`${table.postalCode} IS NULL OR (${trimmedText(table.postalCode, 16)})`,
    ),
    check("member_payment_details_town", trimmedText(table.town, 35)),
    check(
      "member_payment_details_country",
      sql`${table.country} ~ '^[A-Z]{2}$'`,
    ),
  ],
);

/** Bank account and bookkeeping settings; at most one row per organization. */
export const organizationFinance = pgTable(
  "organization_finance",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organizations.id, { onDelete: "cascade" }),
    iban: text("iban"),
    bic: text("bic"),
    expenseAccount: text("expense_account"),
    payableAccount: text("payable_account"),
    datevConsultant: integer("datev_consultant"),
    datevClient: integer("datev_client"),
    fiscalYearStartMonth: smallint("fiscal_year_start_month")
      .notNull()
      .default(1),
    accountLength: smallint("account_length").notNull().default(4),
    /** Pre-selected for new expenses; each expense keeps its own currency. */
    currency: text("currency").notNull().default("CHF"),
    /** Currencies offered for expenses; always includes `currency`. */
    currencies: text("currencies")
      .array()
      .notNull()
      .default(sql`ARRAY['CHF', 'EUR', 'USD', 'GBP']::text[]`),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "organization_finance_iban",
      sql`${table.iban} IS NULL OR ${table.iban} ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'`,
    ),
    check(
      "organization_finance_bic",
      sql`${table.bic} IS NULL OR ${table.bic} ~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$'`,
    ),
    check(
      "organization_finance_expense_account",
      sql`${table.expenseAccount} IS NULL OR ${table.expenseAccount} ~ '^[A-Za-z0-9.-]{1,20}$'`,
    ),
    check(
      "organization_finance_payable_account",
      sql`${table.payableAccount} IS NULL OR ${table.payableAccount} ~ '^[A-Za-z0-9.-]{1,20}$'`,
    ),
    check(
      "organization_finance_datev_consultant",
      sql`${table.datevConsultant} IS NULL OR ${table.datevConsultant} BETWEEN 1001 AND 9999999`,
    ),
    check(
      "organization_finance_datev_client",
      sql`${table.datevClient} IS NULL OR ${table.datevClient} BETWEEN 1 AND 99999`,
    ),
    check(
      "organization_finance_fiscal_year_start_month",
      sql`${table.fiscalYearStartMonth} BETWEEN 1 AND 12`,
    ),
    check(
      "organization_finance_account_length",
      sql`${table.accountLength} BETWEEN 4 AND 8`,
    ),
    check(
      "organization_finance_currency",
      sql`${table.currency} ~ '^[A-Z]{3}$'`,
    ),
    check(
      "organization_finance_currencies",
      sql`array_ndims(${table.currencies}) = 1 AND cardinality(${table.currencies}) BETWEEN 1 AND 50 AND array_to_string(${table.currencies}, ',') ~ '^[A-Z]{3}(,[A-Z]{3})*$' AND ${table.currency} = ANY(${table.currencies})`,
    ),
  ],
);

/** Who changed what and when. Rows are only ever inserted. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    organizationId: organizationId(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** Null for changes made by the system. */
    actorUserId: text("actor_user_id").references(() => authUser.id, {
      onDelete: "set null",
    }),
    /** The actor's name when the change was made. */
    actorName: text("actor_name").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    summary: text("summary").notNull(),
    changes: jsonb("changes").$type<Record<string, unknown>>(),
  },
  (table) => [
    index("audit_events_org_id_idx").on(table.organizationId, table.id),
    index("audit_events_org_entity_idx").on(
      table.organizationId,
      table.entityType,
      table.id,
    ),
  ],
);
