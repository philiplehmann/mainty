ALTER TABLE "absences" ADD COLUMN "start_time" time;--> statement-breakpoint
ALTER TABLE "absences" ADD COLUMN "end_time" time;--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "weekly_hours" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "vacation_days" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "absences" ADD CONSTRAINT "absences_time_window" CHECK ((("absences"."start_time" IS NULL AND "absences"."end_time" IS NULL) OR ("absences"."start_time" IS NOT NULL AND "absences"."end_time" IS NOT NULL AND "absences"."start_time" < "absences"."end_time")) AND ("absences"."start_time" IS NULL OR "absences"."start_date" = "absences"."end_date"));--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_weekly_hours" CHECK ("team_members"."weekly_hours" IS NULL OR "team_members"."weekly_hours" BETWEEN 0 AND 100);--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_vacation_days" CHECK ("team_members"."vacation_days" IS NULL OR "team_members"."vacation_days" BETWEEN 0 AND 365);