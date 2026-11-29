CREATE TYPE "public"."org_role" AS ENUM('owner', 'admin', 'member');--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_id" CHECK ("organizations"."id" = btrim("organizations"."id") AND char_length("organizations"."id") BETWEEN 1 AND 120),
	CONSTRAINT "organizations_name" CHECK ("organizations"."name" = btrim("organizations"."name") AND char_length("organizations"."name") BETWEEN 1 AND 100),
	CONSTRAINT "organizations_revision" CHECK ("organizations"."revision" >= 0)
);
--> statement-breakpoint
-- Existing single-tenant data moves into one organization and keeps its revision.
INSERT INTO "organizations" ("id", "name", "revision")
SELECT 'default', 'My organization', COALESCE((SELECT "revision" FROM "app_metadata" WHERE "id" = 1), 0)
WHERE EXISTS (SELECT 1 FROM "team_members")
	OR EXISTS (SELECT 1 FROM "task_groups")
	OR EXISTS (SELECT 1 FROM "maintenance_tasks")
	OR EXISTS (SELECT 1 FROM "teams");--> statement-breakpoint
DROP INDEX "team_members_user_id_unique";--> statement-breakpoint
DROP INDEX "team_members_email_lower_unique";--> statement-breakpoint
ALTER TABLE "absences" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "task_groups" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "organization_id" text;--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "role" "org_role" DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE "teams" ADD COLUMN "organization_id" text;--> statement-breakpoint
UPDATE "absences" SET "organization_id" = 'default';--> statement-breakpoint
UPDATE "task_groups" SET "organization_id" = 'default';--> statement-breakpoint
UPDATE "maintenance_tasks" SET "organization_id" = 'default';--> statement-breakpoint
UPDATE "team_members" SET "organization_id" = 'default';--> statement-breakpoint
UPDATE "teams" SET "organization_id" = 'default';--> statement-breakpoint
ALTER TABLE "absences" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "task_groups" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "team_members" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "teams" ALTER COLUMN "organization_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_groups" ADD CONSTRAINT "task_groups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_tasks" ADD CONSTRAINT "maintenance_tasks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "absences_org_idx" ON "absences" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "task_groups_org_idx" ON "task_groups" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX "maintenance_tasks_org_idx" ON "maintenance_tasks" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_org_user_unique" ON "team_members" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_org_email_lower_unique" ON "team_members" USING btree ("organization_id",lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_one_owner" ON "team_members" USING btree ("organization_id") WHERE "team_members"."role" = 'owner';--> statement-breakpoint
CREATE INDEX "team_members_user_idx" ON "team_members" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "teams_org_idx" ON "teams" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_owner_linked" CHECK ("team_members"."role" <> 'owner' OR ("team_members"."user_id" IS NOT NULL AND "team_members"."active"));