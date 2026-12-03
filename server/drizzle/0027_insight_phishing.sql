ALTER TABLE "message_security" ALTER COLUMN "version" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "message_insights" ADD COLUMN "phishing" jsonb;