CREATE TYPE "public"."holiday_provider" AS ENUM('date-holidays', 'openholidays');--> statement-breakpoint
CREATE TABLE "holiday_calendars" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"provider" "holiday_provider",
	"country" text,
	"region" text,
	CONSTRAINT "holiday_calendars_id" CHECK ("holiday_calendars"."id" = btrim("holiday_calendars"."id") AND char_length("holiday_calendars"."id") BETWEEN 1 AND 120),
	CONSTRAINT "holiday_calendars_name" CHECK ("holiday_calendars"."name" = btrim("holiday_calendars"."name") AND char_length("holiday_calendars"."name") BETWEEN 1 AND 80),
	CONSTRAINT "holiday_calendars_source" CHECK (("holiday_calendars"."provider" IS NULL AND "holiday_calendars"."country" IS NULL AND "holiday_calendars"."region" IS NULL) OR ("holiday_calendars"."provider" IS NOT NULL AND "holiday_calendars"."country" ~ '^[A-Z]{2}$' AND ("holiday_calendars"."region" IS NULL OR "holiday_calendars"."region" ~ '^[A-Za-z0-9-]{1,40}$')))
);
--> statement-breakpoint
CREATE TABLE "public_holidays" (
	"calendar_id" text NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"custom" boolean DEFAULT false NOT NULL,
	CONSTRAINT "public_holidays_calendar_id_date_pk" PRIMARY KEY("calendar_id","date"),
	CONSTRAINT "public_holidays_name" CHECK ("public_holidays"."name" = btrim("public_holidays"."name") AND char_length("public_holidays"."name") BETWEEN 1 AND 100)
);
--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "holiday_calendar_id" text;--> statement-breakpoint
ALTER TABLE "holiday_calendars" ADD CONSTRAINT "holiday_calendars_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_holidays" ADD CONSTRAINT "public_holidays_calendar_id_holiday_calendars_id_fk" FOREIGN KEY ("calendar_id") REFERENCES "public"."holiday_calendars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "holiday_calendars_org_name_lower_unique" ON "holiday_calendars" USING btree ("organization_id",lower("name"));--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_holiday_calendar_id_holiday_calendars_id_fk" FOREIGN KEY ("holiday_calendar_id") REFERENCES "public"."holiday_calendars"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "team_members_holiday_calendar_idx" ON "team_members" USING btree ("holiday_calendar_id");