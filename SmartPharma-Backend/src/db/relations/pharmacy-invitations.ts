import { relations } from "drizzle-orm";
import { pharmacyInvitations } from "../schema/pharmacy-invitations";
import { pharmacies } from "../schema/pharmacies";
import { users } from "../schema/users";

export const pharmacyInvitationsRelations = relations(
    pharmacyInvitations,
    ({ one }) => ({
        pharmacy: one(pharmacies, {
            fields: [pharmacyInvitations.pharmacyId],
            references: [pharmacies.id],
        }),
        invitedBy: one(users, {
            fields: [pharmacyInvitations.invitedByUserId],
            references: [users.id],
        }),
    })
);
