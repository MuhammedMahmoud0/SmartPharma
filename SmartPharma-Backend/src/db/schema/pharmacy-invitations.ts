import { sql } from "drizzle-orm";
import {
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
    varchar,
} from "drizzle-orm/pg-core";
import { invitationStatusEnum, pharmacyRoleEnum } from "./enums";
import { pharmacies } from "./pharmacies";
import { users } from "./users";

export const pharmacyInvitations = pgTable(
    "pharmacy_invitations",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        pharmacyId: uuid("pharmacy_id")
            .notNull()
            .references(() => pharmacies.id, { onDelete: "cascade" }),
        email: varchar("email", { length: 255 }).notNull(),
        role: pharmacyRoleEnum("role").notNull(),
        tokenHash: text("token_hash").notNull(),
        status: invitationStatusEnum("status").notNull().default("PENDING"),
        invitedByUserId: uuid("invited_by_user_id").references(() => users.id, {
            onDelete: "set null",
        }),
        expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
        acceptedAt: timestamp("accepted_at", { withTimezone: true }),
        acceptedByUserId: uuid("accepted_by_user_id").references(
            () => users.id,
            {
                onDelete: "set null",
            }
        ),
        revokedAt: timestamp("revoked_at", { withTimezone: true }),
        revokedByUserId: uuid("revoked_by_user_id").references(() => users.id, {
            onDelete: "set null",
        }),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [
        check(
            "pharmacy_invitations_email_lowercase",
            sql`${table.email} = lower(${table.email})`
        ),
        check(
            "pharmacy_invitations_role_not_owner",
            sql`${table.role} <> 'OWNER'`
        ),
        uniqueIndex("pharmacy_invitations_token_hash_uq").on(table.tokenHash),
        uniqueIndex("pharmacy_invitations_pending_email_uq")
            .on(table.pharmacyId, table.email)
            .where(sql`${table.status} = 'PENDING'`),
        index("pharmacy_invitations_pharmacy_status_created_idx").on(
            table.pharmacyId,
            table.status,
            table.createdAt
        ),
        index("pharmacy_invitations_email_idx").on(table.email),
        index("pharmacy_invitations_invited_by_idx").on(table.invitedByUserId),
    ]
);

export type PharmacyInvitation = typeof pharmacyInvitations.$inferSelect;
export type NewPharmacyInvitation = typeof pharmacyInvitations.$inferInsert;
