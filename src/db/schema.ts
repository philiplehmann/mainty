import { sql } from "drizzle-orm";
import {
	boolean,
	date,
	index,
	integer,
	pgTable,
	smallint,
	text,
	uniqueIndex,
} from "drizzle-orm/pg-core";
import type { Weekday } from "../types";
import { authUser } from "./auth-schema";

export const defaultWorkingDays: Weekday[] = [0, 1, 2, 3, 4];

export const appMetadata = pgTable("app_metadata", {
	id: integer("id").primaryKey(),
	revision: integer("revision").notNull().default(0),
});

export const teamMembers = pgTable(
	"team_members",
	{
		id: text("id").primaryKey(),
		name: text("name").notNull(),
		email: text("email"),
		userId: text("user_id").references(() => authUser.id, {
			onDelete: "set null",
		}),
		active: boolean("active").notNull().default(true),
		workingDays: smallint("working_days")
			.array()
			.notNull()
			.default(defaultWorkingDays),
		sortOrder: integer("sort_order").notNull().default(0),
	},
	(table) => [
		uniqueIndex("team_members_user_id_unique").on(table.userId),
		uniqueIndex("team_members_email_lower_unique").on(
			sql`lower(${table.email})`,
		),
	],
);

export const taskGroups = pgTable("task_groups", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	policyMode: text("policy_mode").$type<"fixed" | "rotation">().notNull(),
	memberIds: text("member_ids").array().notNull(),
	rotationCycle: text("rotation_cycle")
		.$type<"week" | "occurrence">()
		.notNull(),
	anchorDate: date("anchor_date", { mode: "string" }).notNull(),
});

export const tasks = pgTable(
	"maintenance_tasks",
	{
		id: text("id").primaryKey(),
		title: text("title").notNull(),
		description: text("description").notNull().default(""),
		groupId: text("group_id").references(() => taskGroups.id, {
			onDelete: "set null",
		}),
		policyMode: text("policy_mode").$type<"fixed" | "rotation">(),
		policyMemberIds: text("policy_member_ids").array(),
		policyRotationCycle: text("policy_rotation_cycle").$type<
			"week" | "occurrence"
		>(),
		policyAnchorDate: date("policy_anchor_date", { mode: "string" }),
		weekdays: smallint("weekdays").array().notNull(),
		intervalWeeks: smallint("interval_weeks").notNull().default(1),
		startDate: date("start_date", { mode: "string" }).notNull(),
	},
	(table) => [index("maintenance_tasks_group_idx").on(table.groupId)],
);

export const absences = pgTable(
	"absences",
	{
		id: text("id").primaryKey(),
		memberId: text("member_id")
			.notNull()
			.references(() => teamMembers.id, { onDelete: "cascade" }),
		startDate: date("start_date", { mode: "string" }).notNull(),
		endDate: date("end_date", { mode: "string" }).notNull(),
		reason: text("reason").notNull().default(""),
	},
	(table) => [
		index("absences_member_date_idx").on(
			table.memberId,
			table.startDate,
			table.endDate,
		),
	],
);

export const occurrenceRecords = pgTable("occurrence_records", {
	occurrenceId: text("occurrence_id").primaryKey(),
	completed: boolean("completed").notNull().default(false),
	assigneeOverrideId: text("assignee_override_id").references(
		() => teamMembers.id,
		{ onDelete: "set null" },
	),
});
