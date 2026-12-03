ALTER TABLE "categories" ADD COLUMN "funded_from_play" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "give_percent" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "self_invest_percent" integer DEFAULT 10 NOT NULL;