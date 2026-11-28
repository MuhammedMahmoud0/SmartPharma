import { relations } from "drizzle-orm";
import { refreshTokens } from "../schema/refresh-tokens";
import { users } from "../schema/users";

export const refreshTokensRelations = relations(refreshTokens, ({ one }) => ({
    user: one(users, {
        fields: [refreshTokens.userId],
        references: [users.id],
    }),
    replacedByToken: one(refreshTokens, {
        fields: [refreshTokens.replacedByTokenId],
        references: [refreshTokens.id],
        relationName: "refresh_token_replacement",
    }),
}));
