import { relations } from "drizzle-orm";
import { pharmacyMemberships } from "../schema/pharmacy-memberships";
import { refreshTokens } from "../schema/refresh-tokens";
import { users } from "../schema/users";

export const usersRelations = relations(users, ({ many }) => ({
    pharmacyMemberships: many(pharmacyMemberships),
    refreshTokens: many(refreshTokens),
}));
