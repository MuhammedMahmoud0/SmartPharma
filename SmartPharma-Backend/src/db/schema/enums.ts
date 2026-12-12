import { pgEnum } from "drizzle-orm/pg-core";

export const globalRoleEnum = pgEnum("global_role", ["USER", "SUPER_ADMIN"]);

export const pharmacyStatusEnum = pgEnum("pharmacy_status", [
    "PENDING",
    "ACTIVE",
    "REJECTED",
    "SUSPENDED",
]);

export const pharmacyRoleEnum = pgEnum("pharmacy_role", [
    "OWNER",
    "ADMIN",
    "PHARMACIST",
    "INVENTORY_MANAGER",
]);

export const membershipStatusEnum = pgEnum("membership_status", [
    "PENDING",
    "ACTIVE",
    "SUSPENDED",
]);

export const otpPurposeEnum = pgEnum("otp_purpose", [
    "EMAIL_VERIFICATION",
    "PASSWORD_RESET",
    "EMAIL_CHANGE",
]);

export const oauthProviderEnum = pgEnum("oauth_provider", ["GOOGLE"]);

export const invitationStatusEnum = pgEnum("invitation_status", [
    "PENDING",
    "ACCEPTED",
    "REVOKED",
    "EXPIRED",
]);
