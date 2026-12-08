import {
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid,
    varchar,
} from "drizzle-orm/pg-core";
import { pharmacies } from "./pharmacies";
import { users } from "./users";

export const auditLogs = pgTable(
    "audit_logs",
    {
        id: uuid("id").primaryKey().defaultRandom(),
        actorUserId: uuid("actor_user_id").references(() => users.id, {
            onDelete: "set null",
        }),
        pharmacyId: uuid("pharmacy_id").references(() => pharmacies.id, {
            onDelete: "set null",
        }),
        action: varchar("action", { length: 100 }).notNull(),
        entityType: varchar("entity_type", { length: 50 }),
        entityId: uuid("entity_id"),
        metadata: jsonb("metadata").$type<Record<string, unknown>>(),
        ipAddress: varchar("ip_address", { length: 45 }),
        userAgent: text("user_agent"),
        createdAt: timestamp("created_at", { withTimezone: true })
            .notNull()
            .defaultNow(),
    },
    (table) => [
        index("audit_logs_actor_idx").on(table.actorUserId, table.createdAt),
        index("audit_logs_pharmacy_idx").on(table.pharmacyId, table.createdAt),
        index("audit_logs_action_idx").on(table.action),
    ]
);
