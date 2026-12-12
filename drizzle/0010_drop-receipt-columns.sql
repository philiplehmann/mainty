ALTER TABLE "expenses" DROP CONSTRAINT "expenses_receipt";--> statement-breakpoint
ALTER TABLE "expenses" DROP COLUMN "receipt_key";--> statement-breakpoint
ALTER TABLE "expenses" DROP COLUMN "receipt_name";--> statement-breakpoint
ALTER TABLE "expenses" DROP COLUMN "receipt_type";--> statement-breakpoint
ALTER TABLE "expenses" DROP COLUMN "receipt_size";