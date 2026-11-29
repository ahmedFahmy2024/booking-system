CREATE TABLE "staff_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_key" text NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"actor_user_id" text,
	"actor_name" text,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"reason" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_activity_event_key_unique" UNIQUE("event_key")
);
--> statement-breakpoint
ALTER TABLE "staff_activity" ADD CONSTRAINT "staff_activity_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "staff_activity_occurred_at_idx" ON "staff_activity" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "staff_activity_actor_user_id_idx" ON "staff_activity" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "staff_activity_target_idx" ON "staff_activity" USING btree ("target_type","target_id");