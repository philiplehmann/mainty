ALTER TABLE "task_group_members" DROP CONSTRAINT "task_group_members_one_group";--> statement-breakpoint
CREATE INDEX "task_group_members_member_idx" ON "task_group_members" USING btree ("member_id");