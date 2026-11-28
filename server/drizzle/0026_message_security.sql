CREATE TABLE "message_security" (
	"message_id" bigint PRIMARY KEY NOT NULL,
	"verdict" text NOT NULL,
	"score" integer NOT NULL,
	"signals" jsonb NOT NULL,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"auth" jsonb,
	"version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "message_security" ADD CONSTRAINT "message_security_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_security_verdict" ON "message_security" USING btree ("verdict");--> statement-breakpoint
CREATE INDEX "messages_from_lower" ON "messages" USING btree (lower("from_address"),"date");