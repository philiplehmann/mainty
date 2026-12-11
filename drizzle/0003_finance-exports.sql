CREATE TABLE "member_payment_details" (
	"member_id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"iban" text NOT NULL,
	"bic" text,
	"street" text,
	"postal_code" text,
	"town" text NOT NULL,
	"country" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_payment_details_iban" CHECK ("member_payment_details"."iban" ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'),
	CONSTRAINT "member_payment_details_bic" CHECK ("member_payment_details"."bic" IS NULL OR "member_payment_details"."bic" ~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$'),
	CONSTRAINT "member_payment_details_street" CHECK ("member_payment_details"."street" IS NULL OR ("member_payment_details"."street" = btrim("member_payment_details"."street") AND char_length("member_payment_details"."street") BETWEEN 1 AND 70)),
	CONSTRAINT "member_payment_details_postal_code" CHECK ("member_payment_details"."postal_code" IS NULL OR ("member_payment_details"."postal_code" = btrim("member_payment_details"."postal_code") AND char_length("member_payment_details"."postal_code") BETWEEN 1 AND 16)),
	CONSTRAINT "member_payment_details_town" CHECK ("member_payment_details"."town" = btrim("member_payment_details"."town") AND char_length("member_payment_details"."town") BETWEEN 1 AND 35),
	CONSTRAINT "member_payment_details_country" CHECK ("member_payment_details"."country" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "organization_finance" (
	"organization_id" text PRIMARY KEY NOT NULL,
	"iban" text,
	"bic" text,
	"expense_account" text,
	"payable_account" text,
	"datev_consultant" integer,
	"datev_client" integer,
	"fiscal_year_start_month" smallint DEFAULT 1 NOT NULL,
	"account_length" smallint DEFAULT 4 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_finance_iban" CHECK ("organization_finance"."iban" IS NULL OR "organization_finance"."iban" ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'),
	CONSTRAINT "organization_finance_bic" CHECK ("organization_finance"."bic" IS NULL OR "organization_finance"."bic" ~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$'),
	CONSTRAINT "organization_finance_expense_account" CHECK ("organization_finance"."expense_account" IS NULL OR "organization_finance"."expense_account" ~ '^[A-Za-z0-9.-]{1,20}$'),
	CONSTRAINT "organization_finance_payable_account" CHECK ("organization_finance"."payable_account" IS NULL OR "organization_finance"."payable_account" ~ '^[A-Za-z0-9.-]{1,20}$'),
	CONSTRAINT "organization_finance_datev_consultant" CHECK ("organization_finance"."datev_consultant" IS NULL OR "organization_finance"."datev_consultant" BETWEEN 1001 AND 9999999),
	CONSTRAINT "organization_finance_datev_client" CHECK ("organization_finance"."datev_client" IS NULL OR "organization_finance"."datev_client" BETWEEN 1 AND 99999),
	CONSTRAINT "organization_finance_fiscal_year_start_month" CHECK ("organization_finance"."fiscal_year_start_month" BETWEEN 1 AND 12),
	CONSTRAINT "organization_finance_account_length" CHECK ("organization_finance"."account_length" BETWEEN 4 AND 8)
);
--> statement-breakpoint
ALTER TABLE "member_payment_details" ADD CONSTRAINT "member_payment_details_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_payment_details" ADD CONSTRAINT "member_payment_details_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization_finance" ADD CONSTRAINT "organization_finance_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "member_payment_details_org_idx" ON "member_payment_details" USING btree ("organization_id");