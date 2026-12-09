import { env } from "../../config/env";
import { logger } from "../../config/logger";
import {
    ConflictError,
    ForbiddenError,
    UnauthorizedError,
} from "../../errors/custom.error";
import { isUniqueViolation } from "../../lib/db-errors";
import { hashPassword, verifyPassword } from "../../lib/password";
import type { SafeUser } from "../../types/auth.types";
import { toSafeUser } from "./auth.mapper";
import {
    createUser,
    findMembershipsForUser,
    findUserByEmail,
} from "./auth.repository";
import type {
    AuthRequestMeta,
    AuthSessionResult,
    UserMembership,
} from "./auth.types";
import type { LoginInput, RegisterInput } from "./auth.validation";
import { requestEmailVerification } from "./otp/otp.service";
import { issueTokenPair } from "./token/token.service";

/**
 * Valid bcrypt hash used to keep login timing similar when the account does
 * not exist or has no local password (OAuth-only users).
 */
const DUMMY_PASSWORD_HASH =
    "$2b$12$n.rKrqMJc89cTpMqvIGfSejpiEcJUxNLQm1dzKxi95fozsjqwYfJK";

export async function registerUser(input: RegisterInput): Promise<SafeUser> {
    const email = input.email.trim().toLowerCase();

    const existing = await findUserByEmail(email);
    if (existing) {
        throw new ConflictError(
            "An account with this email already exists",
            "EMAIL_ALREADY_EXISTS"
        );
    }

    const passwordHash = await hashPassword(input.password);

    try {
        const user = await createUser({
            firstName: input.firstName,
            lastName: input.lastName,
            email,
            passwordHash,
            phone: input.phone ?? null,
        });

        if (!user) {
            throw new Error("User insert returned no row");
        }

        try {
            await requestEmailVerification(user);
        } catch (error) {
            logger.error(
                { userId: user.id, error },
                "auth.register.verification_email_failed"
            );
        }

        return toSafeUser(user);
    } catch (error) {
        if (isUniqueViolation(error)) {
            throw new ConflictError(
                "An account with this email already exists",
                "EMAIL_ALREADY_EXISTS"
            );
        }
        throw error;
    }
}

export async function loginUser(
    input: LoginInput,
    meta: AuthRequestMeta = {}
): Promise<AuthSessionResult> {
    const email = input.email.trim().toLowerCase();
    const user = await findUserByEmail(email);

    const passwordHash = user?.passwordHash ?? DUMMY_PASSWORD_HASH;
    const passwordMatches = await verifyPassword(input.password, passwordHash);

    if (!user || !user.passwordHash || !passwordMatches || !user.isActive) {
        logger.warn(
            { email, userId: user?.id ?? null, ip: meta.ipAddress },
            "auth.login.failed"
        );
        throw new UnauthorizedError(
            "Invalid email or password",
            "INVALID_CREDENTIALS"
        );
    }

    if (env.REQUIRE_EMAIL_VERIFICATION && !user.isEmailVerified) {
        throw new ForbiddenError(
            "Please verify your email before signing in",
            "EMAIL_NOT_VERIFIED"
        );
    }

    const tokens = await issueTokenPair(user.id, meta);

    return {
        ...tokens,
        user: toSafeUser(user),
    };
}

export async function getUserMemberships(
    userId: string
): Promise<UserMembership[]> {
    return findMembershipsForUser(userId);
}
