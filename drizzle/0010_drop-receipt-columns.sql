ALTER TABLE "expenses" DROP CONSTRAINT "expenses_receipt";--> statement-breakpoint
-- destructive: 0009_central-files copied every receipt into "files" and linked it through "receipt_file_id".
ALTER TABLE "expenses" DROP COLUMN "receipt_key";--> statement-breakpoint
-- destructive: copied to "files"."name" by 0009_central-files.
ALTER TABLE "expenses" DROP COLUMN "receipt_name";--> statement-breakpoint
-- destructive: copied to "files"."content_type" by 0009_central-files.
ALTER TABLE "expenses" DROP COLUMN "receipt_type";--> statement-breakpoint
-- destructive: copied to "files"."size" by 0009_central-files.
ALTER TABLE "expenses" DROP COLUMN "receipt_size";