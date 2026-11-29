CREATE TYPE "public"."absence_type" AS ENUM('vacation', 'sick', 'accident', 'military', 'training', 'parental', 'compensation', 'other');--> statement-breakpoint
CREATE TYPE "public"."assignment_mode" AS ENUM('fixed', 'rotation');--> statement-breakpoint
CREATE TYPE "public"."rotation_cycle" AS ENUM('week', 'occurrence');--> statement-breakpoint
CREATE TABLE "task_group_members" (
	"group_id" text NOT NULL,
	"member_id" text NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "task_group_members_group_id_member_id_pk" PRIMARY KEY("group_id","member_id"),
	CONSTRAINT "task_group_members_position" UNIQUE("group_id","position"),
	CONSTRAINT "task_group_members_one_group" UNIQUE("member_id"),
	CONSTRAINT "task_group_members_position_range" CHECK ("task_group_members"."position" >= 0)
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
ALTER TABLE "maintenance_tasks" DROP CONSTRAINT "maintenance_tasks_group_id_task_groups_id_fk";
--> statement-breakpoint
ALTER TABLE "task_groups" ALTER COLUMN "policy_mode" SET DATA TYPE "public"."assignment_mode" USING "policy_mode"::"public"."assignment_mode";--> statement-breakpoint
ALTER TABLE "task_groups" ALTER COLUMN "rotation_cycle" SET DATA TYPE "public"."rotation_cycle" USING "rotation_cycle"::"public"."rotation_cycle";--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ALTER COLUMN "policy_mode" SET DATA TYPE "public"."assignment_mode" USING "policy_mode"::"public"."assignment_mode";--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ALTER COLUMN "policy_rotation_cycle" SET DATA TYPE "public"."rotation_cycle" USING "policy_rotation_cycle"::"public"."rotation_cycle";--> statement-breakpoint
ALTER TABLE "absences" ADD COLUMN "type" "absence_type" DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "occurrence_records" ADD COLUMN "task_id" text;--> statement-breakpoint
ALTER TABLE "occurrence_records" ADD COLUMN "occurrence_date" date;--> statement-breakpoint
-- Split the former "<taskId>:<YYYY-MM-DD>" key; records of deleted tasks had no foreign key and are dropped.
UPDATE "occurrence_records" SET
	"task_id" = left("occurrence_id", length("occurrence_id") - 11),
	"occurrence_date" = right("occurrence_id", 10)::date;--> statement-breakpoint
DELETE FROM "occurrence_records" o WHERE NOT EXISTS (
	SELECT 1 FROM "maintenance_tasks" t WHERE t."id" = o."task_id"
);--> statement-breakpoint
ALTER TABLE "occurrence_records" ALTER COLUMN "task_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "occurrence_records" ALTER COLUMN "occurrence_date" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD COLUMN "time_of_day" time;--> statement-breakpoint
ALTER TABLE "task_group_members" ADD CONSTRAINT "task_group_members_group_id_task_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."task_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_group_members" ADD CONSTRAINT "task_group_members_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_policy_members" ADD CONSTRAINT "task_policy_members_task_id_maintenance_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."maintenance_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_policy_members" ADD CONSTRAINT "task_policy_members_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_exceptions" ADD CONSTRAINT "work_exceptions_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_rules" ADD CONSTRAINT "work_rules_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "occurrence_records" ADD CONSTRAINT "occurrence_records_task_id_maintenance_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."maintenance_tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_group_id_task_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."task_groups"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
-- Move roster arrays into join tables, keeping their order; IDs of removed people are skipped.
INSERT INTO "task_group_members" ("group_id", "member_id", "position")
SELECT g."id", m."member_id", m."position" - 1
FROM "task_groups" g
CROSS JOIN LATERAL unnest(g."member_ids") WITH ORDINALITY AS m("member_id", "position")
WHERE EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."id" = m."member_id")
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "task_policy_members" ("task_id", "member_id", "position")
SELECT t."id", m."member_id", m."position" - 1
FROM "maintenance_tasks" t
CROSS JOIN LATERAL unnest(t."policy_member_ids") WITH ORDINALITY AS m("member_id", "position")
WHERE t."group_id" IS NULL
	AND EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."id" = m."member_id")
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Carry each member's legacy weekdays over as an all-day weekly pattern.
INSERT INTO "work_rules" ("member_id", "id", "sort_order", "weekdays", "start_date")
SELECT "id", 'weekly', 0, "working_days", '2000-01-03' FROM "team_members"
WHERE cardinality("working_days") > 0;--> statement-breakpoint
ALTER TABLE "task_groups" DROP COLUMN "member_ids";--> statement-breakpoint
ALTER TABLE "maintenance_tasks" DROP COLUMN "policy_member_ids";--> statement-breakpoint
ALTER TABLE "team_members" DROP COLUMN "working_days";--> statement-breakpoint
ALTER TABLE "occurrence_records" ADD CONSTRAINT "occurrence_records_task_date" UNIQUE("task_id","occurrence_date");--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_id" CHECK ("absences"."id" = btrim("absences"."id") AND char_length("absences"."id") BETWEEN 1 AND 120);--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_date_range" CHECK ("absences"."end_date" >= "absences"."start_date");--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_note" CHECK ("absences"."reason" = btrim("absences"."reason") AND char_length("absences"."reason") <= 180);--> statement-breakpoint
ALTER TABLE "app_metadata" ADD CONSTRAINT "app_metadata_singleton" CHECK ("app_metadata"."id" = 1);--> statement-breakpoint
ALTER TABLE "app_metadata" ADD CONSTRAINT "app_metadata_revision" CHECK ("app_metadata"."revision" >= 0);--> statement-breakpoint
ALTER TABLE "task_groups" ADD CONSTRAINT "task_groups_id" CHECK ("task_groups"."id" = btrim("task_groups"."id") AND char_length("task_groups"."id") BETWEEN 1 AND 120);--> statement-breakpoint
ALTER TABLE "task_groups" ADD CONSTRAINT "task_groups_name" CHECK ("task_groups"."name" = btrim("task_groups"."name") AND char_length("task_groups"."name") BETWEEN 1 AND 100);--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_id" CHECK ("maintenance_tasks"."id" = btrim("maintenance_tasks"."id") AND char_length("maintenance_tasks"."id") BETWEEN 1 AND 120);--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_title" CHECK ("maintenance_tasks"."title" = btrim("maintenance_tasks"."title") AND char_length("maintenance_tasks"."title") BETWEEN 1 AND 160);--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_description" CHECK ("maintenance_tasks"."description" = btrim("maintenance_tasks"."description") AND char_length("maintenance_tasks"."description") <= 1000);--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_weekdays" CHECK (cardinality("maintenance_tasks"."weekdays") = 0 OR (array_ndims("maintenance_tasks"."weekdays") = 1 AND cardinality("maintenance_tasks"."weekdays") <= 7 AND "maintenance_tasks"."weekdays" <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[]));--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_interval_weeks" CHECK ("maintenance_tasks"."interval_weeks" BETWEEN 1 AND 52);--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_time_of_day" CHECK ("maintenance_tasks"."time_of_day" IS NULL OR "maintenance_tasks"."time_of_day" < '24:00');--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_policy" CHECK (("maintenance_tasks"."group_id" IS NOT NULL AND "maintenance_tasks"."policy_mode" IS NULL AND "maintenance_tasks"."policy_rotation_cycle" IS NULL AND "maintenance_tasks"."policy_anchor_date" IS NULL) OR ("maintenance_tasks"."group_id" IS NULL AND "maintenance_tasks"."policy_mode" IS NOT NULL AND "maintenance_tasks"."policy_rotation_cycle" IS NOT NULL AND "maintenance_tasks"."policy_anchor_date" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_id" CHECK ("team_members"."id" = btrim("team_members"."id") AND char_length("team_members"."id") BETWEEN 1 AND 120);--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_name" CHECK ("team_members"."name" = btrim("team_members"."name") AND char_length("team_members"."name") BETWEEN 1 AND 80);--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_email" CHECK ("team_members"."email" IS NULL OR ("team_members"."email" = lower(btrim("team_members"."email")) AND "team_members"."email" ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'));--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_sort_order" CHECK ("team_members"."sort_order" >= 0);--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_linked_email" CHECK ("team_members"."user_id" IS NULL OR "team_members"."email" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "occurrence_records" DROP CONSTRAINT "occurrence_records_task_date";--> statement-breakpoint
ALTER TABLE "occurrence_records" DROP COLUMN "occurrence_id";--> statement-breakpoint
ALTER TABLE "occurrence_records" ADD CONSTRAINT "occurrence_records_task_id_occurrence_date_pk" PRIMARY KEY("task_id","occurrence_date");
