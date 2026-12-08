import { relations } from "drizzle-orm";
import { auditLogs } from "../schema/audit-logs";
import { pharmacies } from "../schema/pharmacies";
import { users } from "../schema/users";

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
    actor: one(users, {
        fields: [auditLogs.actorUserId],
        references: [users.id],
    }),
    pharmacy: one(pharmacies, {
        fields: [auditLogs.pharmacyId],
        references: [pharmacies.id],
    }),
}));
