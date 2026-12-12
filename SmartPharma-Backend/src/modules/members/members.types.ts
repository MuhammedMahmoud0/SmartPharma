import type { MembershipStatus, PharmacyRole } from "../../types/auth.types";

export interface MemberUser {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
}

export interface PublicMember {
    id: string;
    userId: string;
    firstName: string;
    lastName: string;
    email: string;
    role: PharmacyRole;
    status: MembershipStatus;
    createdAt: Date;
    updatedAt: Date;
}
