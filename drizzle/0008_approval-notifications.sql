CREATE TYPE "public"."expense_request_kind" AS ENUM('remove', 'reduce');--> statement-breakpoint
CREATE TYPE "public"."expense_request_status" AS ENUM('pending', 'accepted', 'declined');--> statement-breakpoint
CREATE TABLE "expense_change_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"expense_id" text,
	"member_id" text NOT NULL,
	"kind" "expense_request_kind" NOT NULL,
	"amount_cents" integer,
	"reason" text NOT NULL,
	"status" "expense_request_status" DEFAULT 'pending' NOT NULL,
	"decision_note" text DEFAULT '' NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expense_date" date NOT NULL,
	"expense_amount_cents" integer NOT NULL,
	"currency" text NOT NULL,
	"comment" text NOT NULL,
	CONSTRAINT "expense_change_requests_id" CHECK ("expense_change_requests"."id" = btrim("expense_change_requests"."id") AND char_length("expense_change_requests"."id") BETWEEN 1 AND 120),
	CONSTRAINT "expense_change_requests_reason" CHECK ("expense_change_requests"."reason" = btrim("expense_change_requests"."reason") AND char_length("expense_change_requests"."reason") BETWEEN 1 AND 500),
	CONSTRAINT "expense_change_requests_amount" CHECK (("expense_change_requests"."kind" = 'remove' AND "expense_change_requests"."amount_cents" IS NULL) OR ("expense_change_requests"."kind" = 'reduce' AND "expense_change_requests"."amount_cents" BETWEEN 0 AND 100000000)),
	CONSTRAINT "expense_change_requests_decision_note" CHECK ("expense_change_requests"."decision_note" = btrim("expense_change_requests"."decision_note") AND char_length("expense_change_requests"."decision_note") <= 500)
);
--> statement-breakpoint
CREATE TABLE "expense_repayments" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"expense_id" text NOT NULL,
	"member_id" text NOT NULL,
	"request_id" text,
	"amount_cents" integer NOT NULL,
	"currency" text NOT NULL,
	"reason" text NOT NULL,
	"settled_cents" integer DEFAULT 0 NOT NULL,
	"repaid_by" text,
	"repaid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "expense_repayments_amount" CHECK ("expense_repayments"."amount_cents" BETWEEN 1 AND 100000000),
	CONSTRAINT "expense_repayments_settled" CHECK ("expense_repayments"."settled_cents" BETWEEN 0 AND "expense_repayments"."amount_cents"),
	CONSTRAINT "expense_repayments_currency" CHECK ("expense_repayments"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
CREATE TABLE "notification_reads" (
	"member_id" text PRIMARY KEY NOT NULL,
	"seen_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "absences" ADD COLUMN "requested_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "submitted_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "expenses" SET "submitted_at" = "created_at";--> statement-breakpoint
UPDATE "absences" SET "requested_at" = "reviewed_at" WHERE "reviewed_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "expense_change_requests" ADD CONSTRAINT "expense_change_requests_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_change_requests" ADD CONSTRAINT "expense_change_requests_expense_id_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_change_requests" ADD CONSTRAINT "expense_change_requests_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_change_requests" ADD CONSTRAINT "expense_change_requests_decided_by_team_members_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_repayments" ADD CONSTRAINT "expense_repayments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_repayments" ADD CONSTRAINT "expense_repayments_expense_id_expenses_id_fk" FOREIGN KEY ("expense_id") REFERENCES "public"."expenses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_repayments" ADD CONSTRAINT "expense_repayments_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_repayments" ADD CONSTRAINT "expense_repayments_request_id_expense_change_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."expense_change_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expense_repayments" ADD CONSTRAINT "expense_repayments_repaid_by_team_members_id_fk" FOREIGN KEY ("repaid_by") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_reads" ADD CONSTRAINT "notification_reads_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expense_change_requests_org_status_idx" ON "expense_change_requests" USING btree ("organization_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "expense_change_requests_one_pending" ON "expense_change_requests" USING btree ("expense_id") WHERE "expense_change_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "expense_repayments_org_member_idx" ON "expense_repayments" USING btree ("organization_id","member_id");--> statement-breakpoint
CREATE INDEX "expense_repayments_expense_idx" ON "expense_repayments" USING btree ("expense_id");--> statement-breakpoint
CREATE INDEX "absences_org_status_idx" ON "absences" USING btree ("organization_id","status");--> statement-breakpoint
CREATE INDEX "expenses_org_status_idx" ON "expenses" USING btree ("organization_id","status");