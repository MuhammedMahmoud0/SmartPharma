import { pgTable, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import { oauthProviderEnum } from "./enums";
import { users } from "./users";

export const oauthAccounts = pgTable(
    "oauth_accounts",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        userId: uuid("user_id")
            .notNull()
            .references(() => users.id, { onDelete: "cascade" }),
        provider: oauthProviderEnum("provider").notNull(),
        providerAccountId: varchar("provider_account_id", {
            length: 255,
        }).notNull(),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
        updatedAt: timestamp("updated_at", { withTimezone: true })
            .notNull()
            .defaultNow()
            .$onUpdate(() => new Date()),
    },
    (table) => [
        unique("oauth_accounts_provider_account_uq").on(
            table.provider,
            table.providerAccountId
        ),
        unique("oauth_accounts_user_provider_uq").on(
            table.userId,
            table.provider
        ),
    ]
);

export type OAuthAccount = typeof oauthAccounts.$inferSelect;
export type NewOAuthAccount = typeof oauthAccounts.$inferInsert;
