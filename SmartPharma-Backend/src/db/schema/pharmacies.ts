import { pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { pharmacyStatusEnum } from "./enums";
import { users } from "./users";

export const pharmacies = pgTable("pharmacies", {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 255 }).notNull().unique(),
    description: text("description"),
    logoUrl: text("logo_url"),
    phone: varchar("phone", { length: 20 }).notNull(),
    email: varchar("email", { length: 255 }),
    address: text("address").notNull(),
    city: varchar("city", { length: 100 }).notNull(),
    licenseNumber: varchar("license_number", { length: 100 })
        .notNull()
        .unique(),
    status: pharmacyStatusEnum("status").notNull().default("PENDING"),
    reviewNote: text("review_note"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedByUserId: uuid("reviewed_by_user_id").references(() => users.id, {
        onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
        .notNull()
        .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
        .notNull()
        .defaultNow()
        .$onUpdate(() => new Date()),
});

export type Pharmacy = typeof pharmacies.$inferSelect;
export type NewPharmacy = typeof pharmacies.$inferInsert;
