CREATE TABLE "user_oidc_groups" (
	"user_id" text PRIMARY KEY NOT NULL,
	"groups" text[] NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_oidc_groups_groups" CHECK (array_ndims("user_oidc_groups"."groups") IS NULL OR array_ndims("user_oidc_groups"."groups") = 1)
);
--> statement-breakpoint
DROP INDEX "team_members_one_owner";--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "oidc_owner_group" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "oidc_admin_group" text;--> statement-breakpoint
ALTER TABLE "user_oidc_groups" ADD CONSTRAINT "user_oidc_groups_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_oidc_owner_group" CHECK ("organizations"."oidc_owner_group" IS NULL OR ("organizations"."oidc_owner_group" = btrim("organizations"."oidc_owner_group") AND char_length("organizations"."oidc_owner_group") BETWEEN 1 AND 200));--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_oidc_admin_group" CHECK ("organizations"."oidc_admin_group" IS NULL OR ("organizations"."oidc_owner_group" IS NOT NULL AND "organizations"."oidc_admin_group" = btrim("organizations"."oidc_admin_group") AND char_length("organizations"."oidc_admin_group") BETWEEN 1 AND 200));