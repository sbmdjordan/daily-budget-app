ALTER TABLE "categories" ADD COLUMN "hide_from_budget" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "last_payday_amount_minor" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "last_payday_at" timestamp with time zone;