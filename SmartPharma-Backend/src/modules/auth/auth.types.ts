import type {
    MembershipStatus,
    PharmacyRole,
    PharmacyStatus,
    SafeUser,
} from "../../types/auth.types";
import type { OtpCode } from "../../db/schema/otp-codes";

export type OtpPurpose = OtpCode["purpose"];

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
