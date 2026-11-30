CREATE TYPE "public"."absence_type" AS ENUM('vacation', 'sick', 'accident', 'military', 'training', 'parental', 'compensation', 'other');--> statement-breakpoint
CREATE TYPE "public"."assignment_mode" AS ENUM('fixed', 'rotation');--> statement-breakpoint
CREATE TYPE "public"."expense_status" AS ENUM('pending', 'approved', 'rejected', 'reimbursed');--> statement-breakpoint
CREATE TYPE "public"."org_role" AS ENUM('owner', 'admin', 'member');--> statement-breakpoint
CREATE TYPE "public"."rotation_cycle" AS ENUM('week', 'occurrence');--> statement-breakpoint
CREATE TABLE "absences" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"member_id" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"type" "absence_type" DEFAULT 'other' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"start_time" time,
	"end_time" time,
	CONSTRAINT "absences_id" CHECK ("absences"."id" = btrim("absences"."id") AND char_length("absences"."id") BETWEEN 1 AND 120),
	CONSTRAINT "absences_date_range" CHECK ("absences"."end_date" >= "absences"."start_date"),
	CONSTRAINT "absences_time_window" CHECK ((("absences"."start_time" IS NULL AND "absences"."end_time" IS NULL) OR ("absences"."start_time" IS NOT NULL AND "absences"."end_time" IS NOT NULL AND "absences"."start_time" < "absences"."end_time")) AND ("absences"."start_time" IS NULL OR "absences"."start_date" = "absences"."end_date")),
	CONSTRAINT "absences_note" CHECK ("absences"."reason" = btrim("absences"."reason") AND char_length("absences"."reason") <= 180)
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"organization_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_user_id" text,
	"actor_name" text NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"summary" text NOT NULL,
	"changes" jsonb
);
--> statement-breakpoint
CREATE TABLE "calendar_feeds" (
	"member_id" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_feeds_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"member_id" text NOT NULL,
	"date" date NOT NULL,
	"amount_cents" integer NOT NULL,
	"currency" text DEFAULT 'CHF' NOT NULL,
	"comment" text NOT NULL,
	"status" "expense_status" DEFAULT 'pending' NOT NULL,
	"review_note" text DEFAULT '' NOT NULL,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"receipt_key" text,
	"receipt_name" text,
	"receipt_type" text,
	"receipt_size" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expenses_id" CHECK ("expenses"."id" = btrim("expenses"."id") AND char_length("expenses"."id") BETWEEN 1 AND 120),
	CONSTRAINT "expenses_amount" CHECK ("expenses"."amount_cents" BETWEEN 1 AND 100000000),
	CONSTRAINT "expenses_currency" CHECK ("expenses"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "expenses_comment" CHECK ("expenses"."comment" = btrim("expenses"."comment") AND char_length("expenses"."comment") BETWEEN 1 AND 500),
	CONSTRAINT "expenses_review_note" CHECK ("expenses"."review_note" = btrim("expenses"."review_note") AND char_length("expenses"."review_note") <= 500),
	CONSTRAINT "expenses_receipt" CHECK (("expenses"."receipt_key" IS NULL AND "expenses"."receipt_name" IS NULL AND "expenses"."receipt_type" IS NULL AND "expenses"."receipt_size" IS NULL) OR ("expenses"."receipt_key" IS NOT NULL AND "expenses"."receipt_name" IS NOT NULL AND "expenses"."receipt_type" IS NOT NULL AND "expenses"."receipt_size" > 0))
);
--> statement-breakpoint
CREATE TABLE "occurrence_records" (
	"task_id" text NOT NULL,
	"occurrence_date" date NOT NULL,
	"completed" boolean DEFAULT false NOT NULL,
	"assignee_override_id" text,
	CONSTRAINT "occurrence_records_task_id_occurrence_date_pk" PRIMARY KEY("task_id","occurrence_date")
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_id" CHECK ("organizations"."id" = btrim("organizations"."id") AND char_length("organizations"."id") BETWEEN 1 AND 120),
	CONSTRAINT "organizations_name" CHECK ("organizations"."name" = btrim("organizations"."name") AND char_length("organizations"."name") BETWEEN 1 AND 100),
	CONSTRAINT "organizations_slug" CHECK ("organizations"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("organizations"."slug") <= 60),
	CONSTRAINT "organizations_revision" CHECK ("organizations"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "task_group_members" (
	"group_id" text NOT NULL,
	"member_id" text NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "task_group_members_group_id_member_id_pk" PRIMARY KEY("group_id","member_id"),
	CONSTRAINT "task_group_members_position" UNIQUE("group_id","position"),
	CONSTRAINT "task_group_members_position_range" CHECK ("task_group_members"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "task_groups" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"policy_mode" "assignment_mode" NOT NULL,
	"rotation_cycle" "rotation_cycle" NOT NULL,
	"anchor_date" date NOT NULL,
	CONSTRAINT "task_groups_id" CHECK ("task_groups"."id" = btrim("task_groups"."id") AND char_length("task_groups"."id") BETWEEN 1 AND 120),
	CONSTRAINT "task_groups_name" CHECK ("task_groups"."name" = btrim("task_groups"."name") AND char_length("task_groups"."name") BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "task_policy_members" (
	"task_id" text NOT NULL,
	"member_id" text NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "task_policy_members_task_id_member_id_pk" PRIMARY KEY("task_id","member_id"),
	CONSTRAINT "task_policy_members_position" UNIQUE("task_id","position"),
	CONSTRAINT "task_policy_members_position_range" CHECK ("task_policy_members"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "maintenance_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"title" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"group_id" text,
	"policy_mode" "assignment_mode",
	"policy_rotation_cycle" "rotation_cycle",
	"policy_anchor_date" date,
	"weekdays" smallint[] NOT NULL,
	"interval_weeks" smallint DEFAULT 1 NOT NULL,
	"start_date" date NOT NULL,
	"time_of_day" time,
	CONSTRAINT "maintenance_tasks_id" CHECK ("maintenance_tasks"."id" = btrim("maintenance_tasks"."id") AND char_length("maintenance_tasks"."id") BETWEEN 1 AND 120),
	CONSTRAINT "maintenance_tasks_title" CHECK ("maintenance_tasks"."title" = btrim("maintenance_tasks"."title") AND char_length("maintenance_tasks"."title") BETWEEN 1 AND 160),
	CONSTRAINT "maintenance_tasks_description" CHECK ("maintenance_tasks"."description" = btrim("maintenance_tasks"."description") AND char_length("maintenance_tasks"."description") <= 1000),
	CONSTRAINT "maintenance_tasks_weekdays" CHECK (cardinality("maintenance_tasks"."weekdays") = 0 OR (array_ndims("maintenance_tasks"."weekdays") = 1 AND cardinality("maintenance_tasks"."weekdays") <= 7 AND "maintenance_tasks"."weekdays" <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[])),
	CONSTRAINT "maintenance_tasks_interval_weeks" CHECK ("maintenance_tasks"."interval_weeks" BETWEEN 1 AND 52),
	CONSTRAINT "maintenance_tasks_time_of_day" CHECK ("maintenance_tasks"."time_of_day" IS NULL OR "maintenance_tasks"."time_of_day" < '24:00'),
	CONSTRAINT "maintenance_tasks_policy" CHECK (("maintenance_tasks"."group_id" IS NOT NULL AND "maintenance_tasks"."policy_mode" IS NULL AND "maintenance_tasks"."policy_rotation_cycle" IS NULL AND "maintenance_tasks"."policy_anchor_date" IS NULL) OR ("maintenance_tasks"."group_id" IS NULL AND "maintenance_tasks"."policy_mode" IS NOT NULL AND "maintenance_tasks"."policy_rotation_cycle" IS NOT NULL AND "maintenance_tasks"."policy_anchor_date" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "team_members" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"email" text,
	"user_id" text,
	"role" "org_role" DEFAULT 'member' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"weekly_hours" numeric(5, 2),
	"vacation_days" numeric(5, 2),
	CONSTRAINT "team_members_id" CHECK ("team_members"."id" = btrim("team_members"."id") AND char_length("team_members"."id") BETWEEN 1 AND 120),
	CONSTRAINT "team_members_name" CHECK ("team_members"."name" = btrim("team_members"."name") AND char_length("team_members"."name") BETWEEN 1 AND 80),
	CONSTRAINT "team_members_email" CHECK ("team_members"."email" IS NULL OR ("team_members"."email" = lower(btrim("team_members"."email")) AND "team_members"."email" ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
	CONSTRAINT "team_members_sort_order" CHECK ("team_members"."sort_order" >= 0),
	CONSTRAINT "team_members_weekly_hours" CHECK ("team_members"."weekly_hours" IS NULL OR "team_members"."weekly_hours" BETWEEN 0 AND 100),
	CONSTRAINT "team_members_vacation_days" CHECK ("team_members"."vacation_days" IS NULL OR "team_members"."vacation_days" BETWEEN 0 AND 365),
	CONSTRAINT "team_members_linked_email" CHECK ("team_members"."user_id" IS NULL OR "team_members"."email" IS NOT NULL),
	CONSTRAINT "team_members_owner_linked" CHECK ("team_members"."role" <> 'owner' OR ("team_members"."user_id" IS NOT NULL AND "team_members"."active"))
);
--> statement-breakpoint
CREATE TABLE "team_memberships" (
	"team_id" text NOT NULL,
	"member_id" text NOT NULL,
	CONSTRAINT "team_memberships_team_id_member_id_pk" PRIMARY KEY("team_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"share_absences" boolean DEFAULT true NOT NULL,
	CONSTRAINT "teams_id" CHECK ("teams"."id" = btrim("teams"."id") AND char_length("teams"."id") BETWEEN 1 AND 120),
	CONSTRAINT "teams_name" CHECK ("teams"."name" = btrim("teams"."name") AND char_length("teams"."name") BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "time_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"member_id" text NOT NULL,
	"date" date NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time,
	"comment" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "time_entries_id" CHECK ("time_entries"."id" = btrim("time_entries"."id") AND char_length("time_entries"."id") BETWEEN 1 AND 120),
	CONSTRAINT "time_entries_window" CHECK ("time_entries"."end_time" IS NULL OR "time_entries"."start_time" < "time_entries"."end_time"),
	CONSTRAINT "time_entries_comment" CHECK ("time_entries"."comment" = btrim("time_entries"."comment") AND char_length("time_entries"."comment") <= 500)
);
--> statement-breakpoint
CREATE TABLE "work_exceptions" (
	"member_id" text NOT NULL,
	"date" date NOT NULL,
	"working" boolean NOT NULL,
	"start_time" time,
	"end_time" time,
	CONSTRAINT "work_exceptions_member_id_date_pk" PRIMARY KEY("member_id","date"),
	CONSTRAINT "work_exceptions_time_window" CHECK ((("work_exceptions"."start_time" IS NULL AND "work_exceptions"."end_time" IS NULL) OR ("work_exceptions"."start_time" IS NOT NULL AND "work_exceptions"."end_time" IS NOT NULL AND "work_exceptions"."start_time" < "work_exceptions"."end_time")) AND ("work_exceptions"."working" OR "work_exceptions"."start_time" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "work_rules" (
	"member_id" text NOT NULL,
	"id" text NOT NULL,
	"sort_order" smallint NOT NULL,
	"weekdays" smallint[] NOT NULL,
	"start_time" time,
	"end_time" time,
	"interval_weeks" smallint DEFAULT 1 NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date,
	CONSTRAINT "work_rules_member_id_id_pk" PRIMARY KEY("member_id","id"),
	CONSTRAINT "work_rules_sort_order" UNIQUE("member_id","sort_order"),
	CONSTRAINT "work_rules_id" CHECK ("work_rules"."id" = btrim("work_rules"."id") AND char_length("work_rules"."id") BETWEEN 1 AND 120),
	CONSTRAINT "work_rules_sort_order_range" CHECK ("work_rules"."sort_order" BETWEEN 0 AND 19),
	CONSTRAINT "work_rules_weekdays" CHECK (cardinality("work_rules"."weekdays") >= 1 AND array_ndims("work_rules"."weekdays") = 1 AND cardinality("work_rules"."weekdays") <= 7 AND "work_rules"."weekdays" <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]),
	CONSTRAINT "work_rules_interval_weeks" CHECK ("work_rules"."interval_weeks" BETWEEN 1 AND 52),
	CONSTRAINT "work_rules_time_window" CHECK (("work_rules"."start_time" IS NULL AND "work_rules"."end_time" IS NULL) OR ("work_rules"."start_time" IS NOT NULL AND "work_rules"."end_time" IS NOT NULL AND "work_rules"."start_time" < "work_rules"."end_time")),
	CONSTRAINT "work_rules_date_range" CHECK ("work_rules"."end_date" IS NULL OR "work_rules"."end_date" >= "work_rules"."start_date")
);
--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE "sso_provider" (
	"id" text PRIMARY KEY NOT NULL,
	"issuer" text NOT NULL,
	"domain" text NOT NULL,
	"oidc_config" text,
	"saml_config" text,
	"user_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"organization_id" text,
	CONSTRAINT "sso_provider_provider_id_unique" UNIQUE("provider_id")
);
--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_feeds" ADD CONSTRAINT "calendar_feeds_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_reviewed_by_team_members_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "occurrence_records" ADD CONSTRAINT "occurrence_records_task_id_maintenance_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."maintenance_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "occurrence_records" ADD CONSTRAINT "occurrence_records_assignee_override_id_team_members_id_fk" FOREIGN KEY ("assignee_override_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_group_members" ADD CONSTRAINT "task_group_members_group_id_task_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."task_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_group_members" ADD CONSTRAINT "task_group_members_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_groups" ADD CONSTRAINT "task_groups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_policy_members" ADD CONSTRAINT "task_policy_members_task_id_maintenance_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."maintenance_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_policy_members" ADD CONSTRAINT "task_policy_members_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_group_id_task_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."task_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_memberships" ADD CONSTRAINT "team_memberships_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_exceptions" ADD CONSTRAINT "work_exceptions_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_rules" ADD CONSTRAINT "work_rules_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sso_provider" ADD CONSTRAINT "sso_provider_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "absences_org_idx" ON "absences" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "absences_member_date_idx" ON "absences" USING btree ("member_id","start_date","end_date");--> statement-breakpoint
CREATE INDEX "audit_events_org_id_idx" ON "audit_events" USING btree ("organization_id","id");--> statement-breakpoint
CREATE INDEX "audit_events_org_entity_idx" ON "audit_events" USING btree ("organization_id","entity_type","id");--> statement-breakpoint
CREATE INDEX "expenses_org_date_idx" ON "expenses" USING btree ("organization_id","date");--> statement-breakpoint
CREATE INDEX "expenses_member_idx" ON "expenses" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_slug_unique" ON "organizations" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "task_group_members_member_idx" ON "task_group_members" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "task_groups_org_idx" ON "task_groups" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "maintenance_tasks_org_idx" ON "maintenance_tasks" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "maintenance_tasks_group_idx" ON "maintenance_tasks" USING btree ("group_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_org_user_unique" ON "team_members" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_org_email_lower_unique" ON "team_members" USING btree ("organization_id",lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_one_owner" ON "team_members" USING btree ("organization_id") WHERE "team_members"."role" = 'owner';--> statement-breakpoint
CREATE INDEX "team_members_user_idx" ON "team_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "team_memberships_member_idx" ON "team_memberships" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "teams_org_idx" ON "teams" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "time_entries_org_date_idx" ON "time_entries" USING btree ("organization_id","date");--> statement-breakpoint
CREATE INDEX "time_entries_member_date_idx" ON "time_entries" USING btree ("member_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "time_entries_one_running" ON "time_entries" USING btree ("member_id") WHERE "time_entries"."end_time" IS NULL;--> statement-breakpoint
CREATE INDEX "account_user_id_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_provider_account_unique" ON "account" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "session_user_id_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");