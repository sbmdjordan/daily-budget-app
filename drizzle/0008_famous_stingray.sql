ALTER TABLE "financial_accounts" ADD COLUMN "monzo_webhook_id" text;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "human_reviewed" boolean DEFAULT false NOT NULL;