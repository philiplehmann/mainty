CREATE TYPE "public"."file_kind" AS ENUM('image', 'receipt');--> statement-breakpoint
CREATE TABLE "files" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"content_type" text NOT NULL,
	"size" integer NOT NULL,
	"kind" "file_kind" NOT NULL,
	"member_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_id" CHECK ("files"."id" = btrim("files"."id") AND char_length("files"."id") BETWEEN 1 AND 120),
	CONSTRAINT "files_key" CHECK ("files"."key" = btrim("files"."key") AND char_length("files"."key") BETWEEN 1 AND 1024),
	CONSTRAINT "files_name" CHECK ("files"."name" = btrim("files"."name") AND char_length("files"."name") BETWEEN 1 AND 200),
	CONSTRAINT "files_content_type" CHECK ("files"."content_type" = btrim("files"."content_type") AND char_length("files"."content_type") BETWEEN 1 AND 100),
	CONSTRAINT "files_size" CHECK ("files"."size" > 0)
);
--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "receipt_file_id" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "logo_file_id" text;--> statement-breakpoint
ALTER TABLE "team_members" ADD COLUMN "avatar_file_id" text;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_member_id_team_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."team_members"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "files_key_unique" ON "files" USING btree ("key");--> statement-breakpoint
CREATE INDEX "files_org_idx" ON "files" USING btree ("organization_id");--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_receipt_file_id_files_id_fk" FOREIGN KEY ("receipt_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_logo_file_id_files_id_fk" FOREIGN KEY ("logo_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_avatar_file_id_files_id_fk" FOREIGN KEY ("avatar_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Existing receipts become file records; the stored objects keep their keys.
WITH "moved" AS (
	INSERT INTO "files" ("id", "organization_id", "key", "name", "content_type", "size", "kind", "member_id", "created_at")
	-- Names were cut to 200 characters after trimming, so some start with a space.
	SELECT gen_random_uuid()::text, "organization_id", "receipt_key", COALESCE(NULLIF(btrim("receipt_name"), ''), 'receipt'), "receipt_type", "receipt_size", 'receipt', "member_id", "created_at"
	FROM "expenses"
	WHERE "receipt_key" IS NOT NULL
	RETURNING "id", "key"
)
UPDATE "expenses" SET "receipt_file_id" = "moved"."id" FROM "moved" WHERE "expenses"."receipt_key" = "moved"."key";
