ALTER TABLE "financial_accounts" ADD COLUMN "last_reconciled_drift_minor" integer;--> statement-breakpoint
ALTER TABLE "financial_accounts" ADD COLUMN "last_reconciled_at" timestamp with time zone;