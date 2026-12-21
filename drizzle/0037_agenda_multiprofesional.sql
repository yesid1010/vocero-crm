CREATE TABLE "professional" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text,
	"name" text NOT NULL,
	"specialty" text,
	"color" text,
	"active" boolean DEFAULT true NOT NULL,
	"weekly_hours" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "professional_name_len" CHECK (char_length("professional"."name") between 1 and 120),
	CONSTRAINT "professional_color_hex" CHECK ("professional"."color" is null or "professional"."color" ~ '^#[0-9A-Fa-f]{6}$')
);
--> statement-breakpoint
CREATE TABLE "professional_service" (
	"organization_id" text NOT NULL,
	"professional_id" text NOT NULL,
	"service_id" text NOT NULL,
	CONSTRAINT "professional_service_professional_id_service_id_pk" PRIMARY KEY("professional_id","service_id")
);
--> statement-breakpoint
CREATE TABLE "room" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "room_name_len" CHECK (char_length("room"."name") between 1 and 80)
);
--> statement-breakpoint
CREATE TABLE "service" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"name" text NOT NULL,
	"duration_minutes" integer NOT NULL,
	"buffer_minutes" integer DEFAULT 0 NOT NULL,
	"requires_room" boolean DEFAULT true NOT NULL,
	"price_cents" integer,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "service_name_len" CHECK (char_length("service"."name") between 1 and 120),
	CONSTRAINT "service_duration_range" CHECK ("service"."duration_minutes" between 5 and 480 and "service"."duration_minutes" % 5 = 0),
	CONSTRAINT "service_buffer_range" CHECK ("service"."buffer_minutes" between 0 and 120),
	CONSTRAINT "service_price_nonneg" CHECK ("service"."price_cents" is null or "service"."price_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "service_room" (
	"organization_id" text NOT NULL,
	"service_id" text NOT NULL,
	"room_id" text NOT NULL,
	CONSTRAINT "service_room_service_id_room_id_pk" PRIMARY KEY("service_id","room_id")
);
--> statement-breakpoint
-- fork: 102 — Los UNIQUE (id, organization_id) van antes que las FKs compuestas que los usan.
CREATE UNIQUE INDEX "professional_id_org_uq" ON "professional" USING btree ("id","organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "room_id_org_uq" ON "room" USING btree ("id","organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "service_id_org_uq" ON "service" USING btree ("id","organization_id");--> statement-breakpoint
DROP INDEX "booking_org_active_slot_uq";--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "professional_id" text;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "service_id" text;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "room_id" text;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "buffer_minutes" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "booking" ADD COLUMN "occupied_until" timestamp GENERATED ALWAYS AS (scheduled_at + make_interval(mins => duration_minutes + buffer_minutes)) STORED;--> statement-breakpoint
ALTER TABLE "professional" ADD CONSTRAINT "professional_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional" ADD CONSTRAINT "professional_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_service" ADD CONSTRAINT "professional_service_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_service" ADD CONSTRAINT "professional_service_professional_fk" FOREIGN KEY ("professional_id","organization_id") REFERENCES "public"."professional"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_service" ADD CONSTRAINT "professional_service_service_fk" FOREIGN KEY ("service_id","organization_id") REFERENCES "public"."service"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "room" ADD CONSTRAINT "room_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service" ADD CONSTRAINT "service_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_room" ADD CONSTRAINT "service_room_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_room" ADD CONSTRAINT "service_room_service_fk" FOREIGN KEY ("service_id","organization_id") REFERENCES "public"."service"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_room" ADD CONSTRAINT "service_room_room_fk" FOREIGN KEY ("room_id","organization_id") REFERENCES "public"."room"("id","organization_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "professional_org_user_uq" ON "professional" USING btree ("organization_id","user_id") WHERE "professional"."user_id" is not null;--> statement-breakpoint
CREATE INDEX "professional_org_active_idx" ON "professional" USING btree ("organization_id","active");--> statement-breakpoint
CREATE INDEX "professional_service_org_service_idx" ON "professional_service" USING btree ("organization_id","service_id");--> statement-breakpoint
CREATE UNIQUE INDEX "room_org_name_uq" ON "room" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "service_org_name_uq" ON "service" USING btree ("organization_id",lower("name"));--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_professional_org_fk" FOREIGN KEY ("professional_id","organization_id") REFERENCES "public"."professional"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_service_org_fk" FOREIGN KEY ("service_id","organization_id") REFERENCES "public"."service"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_room_org_fk" FOREIGN KEY ("room_id","organization_id") REFERENCES "public"."room"("id","organization_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_org_professional_when_idx" ON "booking" USING btree ("organization_id","professional_id","scheduled_at");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_org_active_slot_uq" ON "booking" USING btree ("organization_id","scheduled_at") WHERE "booking"."status" in ('agendada','realizada') and "booking"."is_test" = false and "booking"."professional_id" is null;--> statement-breakpoint
ALTER TABLE "booking" ADD CONSTRAINT "booking_buffer_range" CHECK ("booking"."buffer_minutes" between 0 and 120);--> statement-breakpoint
-- fork: 102 — Anti-choques en la BASE (specs/102-agenda-multiprofesional).
-- Escritas a mano: Drizzle no modela EXCLUDE. btree_gist es extensión
-- "trusted" desde PG13: la puede crear el dueño de la base sin superusuario.
CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
-- Un profesional no puede estar en dos citas que se crucen. '[)' permite
-- citas contiguas (9:00–10:00 y 10:00–11:00).
ALTER TABLE "booking" ADD CONSTRAINT "booking_professional_no_overlap"
  EXCLUDE USING gist (
    "organization_id" WITH =,
    "professional_id" WITH =,
    tsrange("scheduled_at", "occupied_until", '[)') WITH &&
  ) WHERE ("status" IN ('agendada','realizada') AND "is_test" = false AND "professional_id" IS NOT NULL);--> statement-breakpoint
-- Una unidad no puede usarse dos veces a la vez.
ALTER TABLE "booking" ADD CONSTRAINT "booking_room_no_overlap"
  EXCLUDE USING gist (
    "organization_id" WITH =,
    "room_id" WITH =,
    tsrange("scheduled_at", "occupied_until", '[)') WITH &&
  ) WHERE ("status" IN ('agendada','realizada') AND "is_test" = false AND "room_id" IS NOT NULL);
