import { SafeUser } from "../../../types/auth.types";

export interface IssuedTokens {
    accessToken: string;
    refreshToken: string;
    refreshTokenExpiresAt: Date;
}

export interface RotatedTokens extends IssuedTokens {
    user: SafeUser;
}

export interface UserSession {
    id: string;
    userAgent: string | null;
    ipAddress: string | null;
    createdAt: Date;
    lastUsedAt: Date | null;
    expiresAt: Date;
    isCurrent: boolean;
}

export type RotationOutcome =
    | { type: "rotated"; tokens: IssuedTokens; user: SafeUser }
    | { type: "reuse" }
    | { type: "expired" }
    | { type: "inactive" }
    | { type: "invalid" };
