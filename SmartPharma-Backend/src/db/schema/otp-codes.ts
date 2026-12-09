import { sql } from "drizzle-orm";
import {
    index,
    integer,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from "drizzle-orm/pg-core";
import { otpPurposeEnum } from "./enums";
import { users } from "./users";

export const otpCodes = pgTable(
    "otp_codes",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => users.id, { onDelete: "cascade" }),
        purpose: otpPurposeEnum("purpose").notNull(),
        codeHash: text("code_hash").notNull(),
        expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
        attempts: integer("attempts").notNull().default(0),
        consumedAt: timestamp("consumed_at", { withTimezone: true }),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index("otp_codes_user_purpose_idx").on(table.userId, table.purpose),
        uniqueIndex("otp_codes_active_uq")
            .on(table.userId, table.purpose)
            .where(sql`consumed_at is null`),
    ]
);

export type OtpCode = typeof otpCodes.$inferSelect;
export type NewOtpCode = typeof otpCodes.$inferInsert;
