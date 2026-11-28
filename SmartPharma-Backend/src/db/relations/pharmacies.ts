import { relations } from "drizzle-orm";
import { pharmacyMemberships } from "../schema/pharmacy-memberships";
import { pharmacies } from "../schema/pharmacies";

export const pharmaciesRelations = relations(pharmacies, ({ many }) => ({
    pharmacyMemberships: many(pharmacyMemberships),
}));
