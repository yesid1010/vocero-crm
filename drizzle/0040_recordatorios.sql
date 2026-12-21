CREATE TABLE "booking_reminder" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"booking_id" text NOT NULL,
	"kind" text NOT NULL,
	"due_at" timestamp NOT NULL,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease_until" timestamp,
	"last_error" text,
	"wa_message_id" text,
	"sent_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "booking_reminder_attempts_nonneg" CHECK ("booking_reminder"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "reminder_settings" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"template_id" text,
	"send_24h" boolean DEFAULT true NOT NULL,
	"send_2h" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "confirmed_at" timestamp;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "confirmed_via" text;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "reminder_opt_out_at" timestamp;--> statement-breakpoint
ALTER TABLE "booking_reminder" ADD CONSTRAINT "booking_reminder_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_reminder" ADD CONSTRAINT "booking_reminder_booking_id_booking_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."booking"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_settings" ADD CONSTRAINT "reminder_settings_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminder_settings" ADD CONSTRAINT "reminder_settings_template_id_template_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."template"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_reminder_booking_kind_uq" ON "booking_reminder" USING btree ("booking_id","kind");--> statement-breakpoint
CREATE INDEX "booking_reminder_due_idx" ON "booking_reminder" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "booking_reminder_org_idx" ON "booking_reminder" USING btree ("organization_id","booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reminder_settings_org_uq" ON "reminder_settings" USING btree ("organization_id");