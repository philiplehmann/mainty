CREATE TYPE "public"."absence_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TABLE "absence_messages" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"absence_id" text NOT NULL,
	"author_member_id" text,
	"author_name" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "absence_messages_id" CHECK ("absence_messages"."id" = btrim("absence_messages"."id") AND char_length("absence_messages"."id") BETWEEN 1 AND 120),
	CONSTRAINT "absence_messages_body" CHECK ("absence_messages"."body" = btrim("absence_messages"."body") AND char_length("absence_messages"."body") BETWEEN 1 AND 1000)
);
--> statement-breakpoint
-- Absences recorded before approvals existed were already in effect.
ALTER TABLE "absences" ADD COLUMN "status" "absence_status" DEFAULT 'approved' NOT NULL;--> statement-breakpoint
ALTER TABLE "absences" ALTER COLUMN "status" SET DEFAULT 'pending';--> statement-breakpoint
ALTER TABLE "absences" ADD COLUMN "reviewed_by" text;--> statement-breakpoint
ALTER TABLE "absences" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "absence_messages" ADD CONSTRAINT "absence_messages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_messages" ADD CONSTRAINT "absence_messages_absence_id_absences_id_fk" FOREIGN KEY ("absence_id") REFERENCES "public"."absences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_messages" ADD CONSTRAINT "absence_messages_author_member_id_team_members_id_fk" FOREIGN KEY ("author_member_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "absence_messages_absence_idx" ON "absence_messages" USING btree ("absence_id","created_at");--> statement-breakpoint
CREATE INDEX "absence_messages_org_idx" ON "absence_messages" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_reviewed_by_team_members_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;