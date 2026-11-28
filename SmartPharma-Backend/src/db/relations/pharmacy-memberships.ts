import { relations } from "drizzle-orm";
import { pharmacyMemberships } from "../schema/pharmacy-memberships";
import { pharmacies } from "../schema/pharmacies";
import { users } from "../schema/users";

export const pharmacyMembershipsRelations = relations(
    pharmacyMemberships,
    ({ one }) => ({
        user: one(users, {
            fields: [pharmacyMemberships.userId],
            references: [users.id],
        }),
        pharmacy: one(pharmacies, {
            fields: [pharmacyMemberships.pharmacyId],
            references: [pharmacies.id],
        }),
    })
);
