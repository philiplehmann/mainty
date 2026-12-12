CREATE TYPE "public"."issue_provider" AS ENUM('github', 'jira');--> statement-breakpoint
CREATE TABLE "integrations" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"provider" "issue_provider" NOT NULL,
	"base_url" text,
	"email" text,
	"account" text NOT NULL,
	"secret" text NOT NULL,
	"webhook_secret" text NOT NULL,
	"time_zone" text DEFAULT 'UTC' NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integrations_id" CHECK ("integrations"."id" = btrim("integrations"."id") AND char_length("integrations"."id") BETWEEN 1 AND 120),
	CONSTRAINT "integrations_jira_site" CHECK (("integrations"."provider" = 'github' AND "integrations"."base_url" IS NULL AND "integrations"."email" IS NULL) OR ("integrations"."provider" = 'jira' AND "integrations"."base_url" ~ '^https://' AND "integrations"."email" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "project_tasks" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"done" boolean DEFAULT false NOT NULL,
	"issue_provider" "issue_provider",
	"issue_key" text,
	"issue_url" text,
	"issue_status" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_tasks_id" CHECK ("project_tasks"."id" = btrim("project_tasks"."id") AND char_length("project_tasks"."id") BETWEEN 1 AND 120),
	CONSTRAINT "project_tasks_name" CHECK ("project_tasks"."name" = btrim("project_tasks"."name") AND char_length("project_tasks"."name") BETWEEN 1 AND 200),
	CONSTRAINT "project_tasks_issue" CHECK (("project_tasks"."issue_provider" IS NULL AND "project_tasks"."issue_key" IS NULL AND "project_tasks"."issue_url" IS NULL) OR ("project_tasks"."issue_provider" IS NOT NULL AND "project_tasks"."issue_key" IS NOT NULL AND "project_tasks"."issue_url" ~ '^https://'))
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"client" text DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"auto_import" boolean DEFAULT false NOT NULL,
	"log_work" boolean DEFAULT false NOT NULL,
	"issue_provider" "issue_provider",
	"issue_project" text,
	"issue_base_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_id" CHECK ("projects"."id" = btrim("projects"."id") AND char_length("projects"."id") BETWEEN 1 AND 120),
	CONSTRAINT "projects_name" CHECK ("projects"."name" = btrim("projects"."name") AND char_length("projects"."name") BETWEEN 1 AND 100),
	CONSTRAINT "projects_client" CHECK ("projects"."client" = btrim("projects"."client") AND char_length("projects"."client") <= 100),
	CONSTRAINT "projects_description" CHECK ("projects"."description" = btrim("projects"."description") AND char_length("projects"."description") <= 1000),
	CONSTRAINT "projects_issue_source" CHECK (("projects"."issue_provider" IS NULL AND "projects"."issue_project" IS NULL AND "projects"."issue_base_url" IS NULL) OR ("projects"."issue_provider" = 'github' AND "projects"."issue_project" IS NOT NULL AND "projects"."issue_base_url" IS NULL) OR ("projects"."issue_provider" = 'jira' AND "projects"."issue_project" IS NOT NULL AND "projects"."issue_base_url" ~ '^https://'))
);
--> statement-breakpoint
ALTER TABLE "time_entries" ADD COLUMN "project_id" text;--> statement-breakpoint
ALTER TABLE "time_entries" ADD COLUMN "task_id" text;--> statement-breakpoint
ALTER TABLE "time_entries" ADD COLUMN "worklog_issue_key" text;--> statement-breakpoint
ALTER TABLE "time_entries" ADD COLUMN "worklog_id" text;--> statement-breakpoint
ALTER TABLE "time_entries" ADD COLUMN "worklog_error" text;--> statement-breakpoint
ALTER TABLE "integrations" ADD CONSTRAINT "integrations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "integrations_org_provider_unique" ON "integrations" USING btree ("organization_id","provider");--> statement-breakpoint
CREATE INDEX "project_tasks_project_idx" ON "project_tasks" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "project_tasks_org_idx" ON "project_tasks" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_tasks_project_issue_unique" ON "project_tasks" USING btree ("project_id","issue_provider","issue_key") WHERE "project_tasks"."issue_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "projects_org_idx" ON "projects" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_org_name_lower_unique" ON "projects" USING btree ("organization_id",lower("name"));--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_task_id_project_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."project_tasks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "time_entries_project_idx" ON "time_entries" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "time_entries_task_idx" ON "time_entries" USING btree ("task_id");--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_task_needs_project" CHECK ("time_entries"."task_id" IS NULL OR "time_entries"."project_id" IS NOT NULL);