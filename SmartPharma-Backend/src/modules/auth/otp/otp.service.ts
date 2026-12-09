import { eq } from "drizzle-orm";
import { env } from "../../../config/env";
import { logger } from "../../../config/logger";
import { db } from "../../../db";
import { users } from "../../../db/schema";
import type { OtpCode } from "../../../db/schema/otp-codes";
import type { User } from "../../../db/schema/users";
import type { Transaction } from "../../../db/types";
import {
    BadRequestError,
    TooManyRequestsError,
} from "../../../errors/custom.error";
import { writeAuditLog } from "../../../lib/audit";
import {
    passwordResetEmail,
    verificationEmail,
} from "../../../lib/email-templates";
import { sendMail } from "../../../lib/mailer";
import {
    generateOtp,
    hashOtp,
    otpExpiresAt,
    otpMatches,
} from "../../../lib/otp";
import { hashPassword, verifyPassword } from "../../../lib/password";
import { hashRefreshToken } from "../../../lib/refresh-token";
import type { SafeUser } from "../../../types/auth.types";
import { toSafeUser } from "../auth.mapper";
import {
    findUserByEmail,
    findUserById,
    lockUserInTx,
} from "../auth.repository";
import type { AuthRequestMeta, OtpPurpose } from "../auth.types";
import {
    deleteOtp,
    findActiveOtpForUpdate,
    incrementOtpAttempts,
    insertOtp,
    updateOtp,
} from "./otp.repository";
import {
    revokeAllUserTokens,
    revokeOtherUserTokens,
} from "../token/token.repository";

interface OtpIssueResult {
    sent: boolean;
    retryAfterSeconds?: number;
}

type IssueOutcome =
    { sent: true; code: string } | { sent: false; retryAfterSeconds: number };

type OtpCheckOutcome =
    | { status: "ok" }
    | { status: "invalid" }
    | { status: "expired" }
    | { status: "attempts_exceeded" };

async function issueOtp(
    user: User,
    purpose: OtpPurpose,
    enforceCooldown: boolean
): Promise<OtpIssueResult> {
    const now = new Date();

    const outcome = await db.transaction<IssueOutcome>(async (tx) => {
        await lockUserInTx(tx, user.id);

        const active = await findActiveOtpForUpdate(tx, user.id, purpose);

        if (enforceCooldown && active) {
            const elapsed = now.getTime() - active.createdAt.getTime();
            const cooldownMs = env.OTP_RESEND_SECONDS * 1000;

            if (elapsed < cooldownMs) {
                return {
                    sent: false,
                    retryAfterSeconds: Math.ceil((cooldownMs - elapsed) / 1000),
                };
            }
        }

        const code = generateOtp();
        const values = {
            codeHash: hashOtp(code),
            expiresAt: otpExpiresAt(now),
            createdAt: now,
        };

        if (active) {
            await updateOtp(tx, active.id, values);
        } else {
            await insertOtp(tx, { userId: user.id, purpose, ...values });
        }

        return { sent: true, code };
    });

    if (!outcome.sent) {
        return {
            sent: false,
            retryAfterSeconds: outcome.retryAfterSeconds,
        };
    }

    try {
        const content =
            purpose === "EMAIL_VERIFICATION"
                ? verificationEmail(user.firstName, outcome.code)
                : passwordResetEmail(user.firstName, outcome.code);

        await sendMail({ to: user.email, ...content });
    } catch (error) {
        logger.error(
            { userId: user.id, purpose, error },
            "auth.otp.send_failed"
        );
    }

    return { sent: true };
}

async function checkOtp(
    tx: Transaction,
    active: OtpCode | undefined,
    code: string,
    now: Date
): Promise<OtpCheckOutcome> {
    if (!active) {
        return { status: "invalid" };
    }

    if (active.expiresAt.getTime() <= now.getTime()) {
        await deleteOtp(tx, active.id);
        return { status: "expired" };
    }

    if (active.attempts >= env.OTP_MAX_ATTEMPTS) {
        await deleteOtp(tx, active.id);
        return { status: "attempts_exceeded" };
    }

    if (!otpMatches(code, active.codeHash)) {
        await incrementOtpAttempts(tx, active.id);
        return { status: "invalid" };
    }

    await deleteOtp(tx, active.id);
    return { status: "ok" };
}

function throwOtpFailure(
    status: Exclude<OtpCheckOutcome["status"], "ok">
): never {
    switch (status) {
        case "expired":
            throw new BadRequestError(
                "Verification code expired",
                undefined,
                "OTP_EXPIRED"
            );
        case "attempts_exceeded":
            throw new BadRequestError(
                "Too many verification attempts",
                undefined,
                "OTP_ATTEMPTS_EXCEEDED"
            );
        case "invalid":
            throw new BadRequestError(
                "Invalid verification code",
                undefined,
                "OTP_INVALID"
            );
    }
}

export async function requestEmailVerification(user: User): Promise<void> {
    await issueOtp(user, "EMAIL_VERIFICATION", false);
}

export async function resendVerificationEmail(email: string): Promise<void> {
    const user = await findUserByEmail(email);

    if (!user || !user.isActive || user.isEmailVerified) {
        return;
    }

    const result = await issueOtp(user, "EMAIL_VERIFICATION", true);

    if (!result.sent) {
        throw new TooManyRequestsError(
            "Please wait before requesting another code",
            result.retryAfterSeconds ?? env.OTP_RESEND_SECONDS,
            "OTP_RESEND_COOLDOWN"
        );
    }
}

export async function requestPasswordReset(email: string): Promise<void> {
    const user = await findUserByEmail(email);

    if (!user || !user.isActive) {
        return;
    }

    // Always behave the same externally; a cooldown just skips the email.
    await issueOtp(user, "PASSWORD_RESET", true);
}

export async function verifyEmailAddress(
    email: string,
    code: string,
    meta: AuthRequestMeta = {}
): Promise<SafeUser> {
    const user = await findUserByEmail(email);

    if (!user) {
        logger.warn({ reason: "user_not_found" }, "auth.otp.failed");
        throw new BadRequestError(
            "Invalid verification code",
            undefined,
            "OTP_INVALID"
        );
    }

    if (user.isEmailVerified) {
        return toSafeUser(user);
    }

    const now = new Date();

    const outcome = await db.transaction<OtpCheckOutcome>(async (tx) => {
        const active = await findActiveOtpForUpdate(
            tx,
            user.id,
            "EMAIL_VERIFICATION"
        );
        const check = await checkOtp(tx, active, code, now);

        if (check.status !== "ok") {
            return check;
        }

        await tx
            .update(users)
            .set({ isEmailVerified: true })
            .where(eq(users.id, user.id));

        await writeAuditLog(
            {
                action: "auth.email.verified",
                actorUserId: user.id,
                entityType: "user",
                entityId: user.id,
            },
            {
                tx,
                ipAddress: meta.ipAddress,
                userAgent: meta.userAgent,
            }
        );

        return check;
    });

    if (outcome.status !== "ok") {
        logger.warn(
            {
                userId: user.id,
                purpose: "EMAIL_VERIFICATION",
                reason: outcome.status,
            },
            "auth.otp.failed"
        );
        throwOtpFailure(outcome.status);
    }

    const updated = await findUserById(user.id);
    return toSafeUser(updated ?? { ...user, isEmailVerified: true });
}

export async function resetPasswordWithOtp(
    email: string,
    code: string,
    password: string,
    meta: AuthRequestMeta = {}
): Promise<void> {
    const user = await findUserByEmail(email);

    if (!user || !user.isActive) {
        logger.warn({ reason: "user_not_found" }, "auth.otp.failed");
        throw new BadRequestError(
            "Invalid verification code",
            undefined,
            "OTP_INVALID"
        );
    }

    const now = new Date();

    const outcome = await db.transaction<OtpCheckOutcome>(async (tx) => {
        const active = await findActiveOtpForUpdate(
            tx,
            user.id,
            "PASSWORD_RESET"
        );
        const check = await checkOtp(tx, active, code, now);

        if (check.status !== "ok") {
            return check;
        }

        const passwordHash = await hashPassword(password);
        const revokedAt = new Date();

        await tx
            .update(users)
            .set({ passwordHash })
            .where(eq(users.id, user.id));

        await revokeAllUserTokens(tx, user.id, revokedAt);

        await writeAuditLog(
            {
                action: "auth.password.reset",
                actorUserId: user.id,
                entityType: "user",
                entityId: user.id,
            },
            {
                tx,
                ipAddress: meta.ipAddress,
                userAgent: meta.userAgent,
            }
        );

        return check;
    });

    if (outcome.status !== "ok") {
        logger.warn(
            {
                userId: user.id,
                purpose: "PASSWORD_RESET",
                reason: outcome.status,
            },
            "auth.otp.failed"
        );
        throwOtpFailure(outcome.status);
    }
}

export async function changePasswordForUser(
    userId: string,
    currentPassword: string,
    newPassword: string,
    currentRawToken: string | undefined,
    meta: AuthRequestMeta = {}
): Promise<void> {
    const user = await findUserById(userId);

    if (!user || !user.passwordHash) {
        throw new BadRequestError(
            "Current password is incorrect",
            undefined,
            "INVALID_CURRENT_PASSWORD"
        );
    }

    const matches = await verifyPassword(currentPassword, user.passwordHash);

    if (!matches) {
        logger.warn({ userId }, "auth.password.change_failed");
        throw new BadRequestError(
            "Current password is incorrect",
            undefined,
            "INVALID_CURRENT_PASSWORD"
        );
    }

    const passwordHash = await hashPassword(newPassword);
    const keepTokenHash = currentRawToken
        ? hashRefreshToken(currentRawToken)
        : null;
    const revokedAt = new Date();

    await db.transaction(async (tx) => {
        await tx
            .update(users)
            .set({ passwordHash })
            .where(eq(users.id, userId));

        await revokeOtherUserTokens(tx, userId, keepTokenHash, revokedAt);

        await writeAuditLog(
            {
                action: "auth.password.changed",
                actorUserId: userId,
                entityType: "user",
                entityId: userId,
            },
            {
                tx,
                ipAddress: meta.ipAddress,
                userAgent: meta.userAgent,
            }
        );
    });
}
