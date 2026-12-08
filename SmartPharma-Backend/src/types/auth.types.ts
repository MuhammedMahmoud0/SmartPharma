import type { PharmacyMembership } from "../db/schema/pharmacy-memberships";
import type { Pharmacy } from "../db/schema/pharmacies";
import type { User } from "../db/schema/users";

export type GlobalRole = User["globalRole"];
export type PharmacyRole = PharmacyMembership["role"];
export type MembershipStatus = PharmacyMembership["status"];
export type PharmacyStatus = Pharmacy["status"];

export type AuthenticatedUser = Omit<User, "passwordHash">;

export interface TenantContext {
    pharmacy: Pharmacy;
    membership: PharmacyMembership;
}

export interface AccessTokenPayload {
    sub: string;
    type: "access";
    iat: number;
    exp: number;
}

export type SafeUser = Omit<User, "passwordHash">;
