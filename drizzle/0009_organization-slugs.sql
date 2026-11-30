ALTER TABLE "organizations" ADD COLUMN "slug" text;--> statement-breakpoint
-- Existing organizations get a slug derived from their name (mirrors slugify in
-- src/slug.ts for common accents); name clashes get a short id-based suffix.
WITH "base" AS (
	SELECT "id", "created_at",
		COALESCE(NULLIF(btrim(left(btrim(regexp_replace(
			translate(replace(lower("name"), 'ß', 'ss'),
				'àáâãäåçèéêëìíîïñòóôõöùúûüýÿ', 'aaaaaaceeeeiiiinooooouuuuyy'),
			'[^a-z0-9]+', '-', 'g'), '-'), 52), '-'), ''), 'org') AS "slug"
	FROM "organizations"
), "ranked" AS (
	SELECT "id", "slug",
		row_number() OVER (PARTITION BY "slug" ORDER BY "created_at", "id") AS "position"
	FROM "base"
)
UPDATE "organizations" SET "slug" = CASE
	WHEN "ranked"."position" = 1 THEN "ranked"."slug"
	ELSE "ranked"."slug" || '-' || left(md5("organizations"."id"), 6)
END
FROM "ranked" WHERE "ranked"."id" = "organizations"."id";--> statement-breakpoint
ALTER TABLE "organizations" ALTER COLUMN "slug" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_slug_unique" ON "organizations" USING btree ("slug");--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_slug" CHECK ("organizations"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("organizations"."slug") <= 60);
