import type {
    Pharmacy,
    PharmacyInvitation,
    PharmacyMembership,
} from "../../db/schema";
import type { PharmacyRole } from "../../types/auth.types";

export type InvitationStatus = PharmacyInvitation["status"];

export interface PublicInvitation {
    id: string;
    email: string;
    role: PharmacyRole;
    status: InvitationStatus;
    invitedByUserId: string | null;
    expiresAt: Date;
    acceptedAt: Date | null;
    acceptedByUserId: string | null;
    revokedAt: Date | null;
    revokedByUserId: string | null;
    createdAt: Date;
    updatedAt: Date;
}

export interface CreatedInvitationResult {
    invitation: PublicInvitation;
    emailSent: boolean;
}

export interface AcceptedInvitationResult {
    invitation: PublicInvitation;
    membership: PharmacyMembership;
    pharmacy: Pharmacy;
}
