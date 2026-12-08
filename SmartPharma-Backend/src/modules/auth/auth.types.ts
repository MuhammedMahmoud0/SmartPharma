import type {
    MembershipStatus,
    PharmacyRole,
    PharmacyStatus,
    SafeUser,
} from "../../types/auth.types";

export interface AuthRequestMeta {
    ipAddress?: string;
    userAgent?: string;
}

export interface AuthSessionResult {
    accessToken: string;
    refreshToken: string;
    refreshTokenExpiresAt: Date;
    user: SafeUser;
}

export interface UserMembership {
    pharmacyId: string;
    name: string;
    slug: string;
    pharmacyStatus: PharmacyStatus;
    role: PharmacyRole;
    membershipStatus: MembershipStatus;
}
