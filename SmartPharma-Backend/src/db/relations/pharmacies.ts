import { relations } from "drizzle-orm";
import { auditLogs } from "../schema/audit-logs";
import { pharmacies } from "../schema/pharmacies";
import { pharmacyInvitations } from "../schema/pharmacy-invitations";
import { pharmacyMemberships } from "../schema/pharmacy-memberships";

export const pharmaciesRelations = relations(pharmacies, ({ many }) => ({
    pharmacyMemberships: many(pharmacyMemberships),
    pharmacyInvitations: many(pharmacyInvitations),
    auditLogs: many(auditLogs),
}));
