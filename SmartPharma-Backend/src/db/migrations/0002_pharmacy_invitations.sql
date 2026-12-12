CREATE TYPE "public"."invitation_status" AS ENUM('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED');--> statement-breakpoint
CREATE TABLE "pharmacy_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pharmacy_id" uuid NOT NULL,
	"email" varchar(255) NOT NULL,
	"role" "pharmacy_role" NOT NULL,
	"token_hash" text NOT NULL,
	"status" "invitation_status" DEFAULT 'PENDING' NOT NULL,
	"invited_by_user_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pharmacy_invitations_email_lowercase" CHECK ("pharmacy_invitations"."email" = lower("pharmacy_invitations"."email")),
	CONSTRAINT "pharmacy_invitations_role_not_owner" CHECK ("pharmacy_invitations"."role" <> 'OWNER')
);
--> statement-breakpoint
ALTER TABLE "pharmacy_invitations" ADD CONSTRAINT "pharmacy_invitations_pharmacy_id_pharmacies_id_fk" FOREIGN KEY ("pharmacy_id") REFERENCES "public"."pharmacies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pharmacy_invitations" ADD CONSTRAINT "pharmacy_invitations_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pharmacy_invitations" ADD CONSTRAINT "pharmacy_invitations_accepted_by_user_id_users_id_fk" FOREIGN KEY ("accepted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pharmacy_invitations" ADD CONSTRAINT "pharmacy_invitations_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pharmacy_invitations_token_hash_uq" ON "pharmacy_invitations" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "pharmacy_invitations_pending_email_uq" ON "pharmacy_invitations" USING btree ("pharmacy_id","email") WHERE "pharmacy_invitations"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "pharmacy_invitations_pharmacy_status_created_idx" ON "pharmacy_invitations" USING btree ("pharmacy_id","status","created_at");--> statement-breakpoint
CREATE INDEX "pharmacy_invitations_email_idx" ON "pharmacy_invitations" USING btree ("email");--> statement-breakpoint
CREATE INDEX "pharmacy_invitations_invited_by_idx" ON "pharmacy_invitations" USING btree ("invited_by_user_id");