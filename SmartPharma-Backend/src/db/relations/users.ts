import { relations } from "drizzle-orm";
import { auditLogs } from "../schema/audit-logs";
import { oauthAccounts } from "../schema/oauth-accounts";
import { otpCodes } from "../schema/otp-codes";
import { pharmacyInvitations } from "../schema/pharmacy-invitations";
import { pharmacyMemberships } from "../schema/pharmacy-memberships";
import { refreshTokens } from "../schema/refresh-tokens";
import { users } from "../schema/users";

export const usersRelations = relations(users, ({ many }) => ({
    pharmacyMemberships: many(pharmacyMemberships),
    pharmacyInvitations: many(pharmacyInvitations),
    refreshTokens: many(refreshTokens),
    otpCodes: many(otpCodes),
    oauthAccounts: many(oauthAccounts),
    auditLogs: many(auditLogs),
}));
