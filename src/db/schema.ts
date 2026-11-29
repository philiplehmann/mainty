import { type SQL, sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	boolean,
	check,
	date,
	index,
	integer,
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
import { absenceTypeValues, orgRoleValues } from "../types";
import { authUser } from "./auth-schema";

export const absenceType = pgEnum("absence_type", absenceTypeValues);
export const assignmentMode = pgEnum("assignment_mode", ["fixed", "rotation"]);
export const rotationCycle = pgEnum("rotation_cycle", ["week", "occurrence"]);
export const orgRole = pgEnum("org_role", orgRoleValues);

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

/** A tenant: every plan record belongs to exactly one organization. */
export const organizations = pgTable(
	"organizations",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		/** Optimistic-concurrency counter for the organization's plan. */
		revision: integer("revision").notNull().default(0),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		check("organizations_id", trimmedText(table.id, 120)),
		check("organizations_name", trimmedText(table.name, 100)),
		check("organizations_revision", sql`${table.revision} >= 0`),
	],
);

function organizationId() {
	return text("organization_id")
		.notNull()
		.references(() => organizations.id, { onDelete: "cascade" });
}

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
	},
	(table) => [
		uniqueIndex("team_members_org_user_unique").on(
			table.organizationId,
			table.userId,
		),
		uniqueIndex("team_members_org_email_lower_unique").on(
			table.organizationId,
			sql`lower(${table.email})`,
		),
		uniqueIndex("team_members_one_owner")
			.on(table.organizationId)
			.where(sql`${table.role} = 'owner'`),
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
		check(
			"team_members_owner_linked",
			sql`${table.role} <> 'owner' OR (${table.userId} IS NOT NULL AND ${table.active})`,
		),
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
		/** Both null for whole days; otherwise the hours off on a single date. */
		startTime: time("start_time"),
		endTime: time("end_time"),
	},
	(table) => [
		index("absences_org_idx").on(table.organizationId),
		index("absences_member_date_idx").on(
			table.memberId,
			table.startDate,
			table.endDate,
		),
		check("absences_id", trimmedText(table.id, 120)),
		check("absences_date_range", sql`${table.endDate} >= ${table.startDate}`),
		check(
			"absences_time_window",
			sql`(${timeWindow(table.startTime, table.endTime)}) AND (${table.startTime} IS NULL OR ${table.startDate} = ${table.endDate})`,
		),
		check(
			"absences_note",
			sql`${table.note} = btrim(${table.note}) AND char_length(${table.note}) <= 180`,
		),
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
