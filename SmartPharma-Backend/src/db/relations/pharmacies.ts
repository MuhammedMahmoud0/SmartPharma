import { relations } from "drizzle-orm";
import { auditLogs } from "../schema/audit-logs";
import { pharmacies } from "../schema/pharmacies";
import { pharmacyMemberships } from "../schema/pharmacy-memberships";

export const pharmaciesRelations = relations(pharmacies, ({ many }) => ({
    pharmacyMemberships: many(pharmacyMemberships),
    auditLogs: many(auditLogs),
}));
