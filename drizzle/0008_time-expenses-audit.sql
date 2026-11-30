CREATE TYPE "public"."expense_status" AS ENUM('pending', 'approved', 'rejected', 'reimbursed');--> statement-breakpoint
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
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_reviewed_by_team_members_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_entries" ADD CONSTRAINT "time_entries_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_org_id_idx" ON "audit_events" USING btree ("organization_id","id");--> statement-breakpoint
CREATE INDEX "audit_events_org_entity_idx" ON "audit_events" USING btree ("organization_id","entity_type","id");--> statement-breakpoint
CREATE INDEX "expenses_org_date_idx" ON "expenses" USING btree ("organization_id","date");--> statement-breakpoint
CREATE INDEX "expenses_member_idx" ON "expenses" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "time_entries_org_date_idx" ON "time_entries" USING btree ("organization_id","date");--> statement-breakpoint
CREATE INDEX "time_entries_member_date_idx" ON "time_entries" USING btree ("member_id","date");--> statement-breakpoint
CREATE UNIQUE INDEX "time_entries_one_running" ON "time_entries" USING btree ("member_id") WHERE "time_entries"."end_time" IS NULL;