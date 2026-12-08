import { relations } from "drizzle-orm";
import { oauthAccounts } from "../schema/oauth-accounts";
import { users } from "../schema/users";

export const oauthAccountsRelations = relations(oauthAccounts, ({ one }) => ({
    user: one(users, {
        fields: [oauthAccounts.userId],
        references: [users.id],
    }),
}));
