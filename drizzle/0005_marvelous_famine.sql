ALTER TABLE "users" ADD COLUMN "main_account_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "bucket_accounts" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "payday_state" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_main_account_id_financial_accounts_id_fk" FOREIGN KEY ("main_account_id") REFERENCES "public"."financial_accounts"("id") ON DELETE set null ON UPDATE no action;