import { index, pgTable, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { membershipStatusEnum, pharmacyRoleEnum } from "./enums";
import { pharmacies } from "./pharmacies";
import { users } from "./users";

export const pharmacyMemberships = pgTable(
    "pharmacy_memberships",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => users.id, { onDelete: "cascade" }),
        pharmacyId: uuid("pharmacy_id")
            .notNull()
            .references(() => pharmacies.id, { onDelete: "cascade" }),
        role: pharmacyRoleEnum("role").notNull(),
        status: membershipStatusEnum("status").notNull().default("PENDING"),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [
        unique("pharmacy_memberships_user_id_pharmacy_id_unique").on(
            table.userId,
            table.pharmacyId
        ),
        index("pharmacy_memberships_user_id_idx").on(table.userId),
        index("pharmacy_memberships_pharmacy_id_idx").on(table.pharmacyId),
    ]
);

export type PharmacyMembership = typeof pharmacyMemberships.$inferSelect;
export type NewPharmacyMembership = typeof pharmacyMemberships.$inferInsert;
