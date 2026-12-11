import { db } from "../../db";
import type { User } from "../../db/schema/users";
import {
    ConflictError,
    NotFoundError,
    UnauthorizedError,
} from "../../errors/custom.error";
import type { SafeUser } from "../../types/auth.types";
import { writeAuditLog } from "../../lib/audit";
import { isUniqueViolation } from "../../lib/db-errors";
import { verifyGoogleIdToken, type GoogleProfile } from "../../lib/google";
import { toSafeUser } from "./auth.mapper";
import {
    createOAuthAccountInTx,
    createUserInTx,
    deleteOAuthAccountInTx,
    findOAuthAccount,
    findOAuthAccountForUser,
    findUserByEmail,
    findUserById,
    findUserByIdInTx,
    lockUserInTx,
    setUserEmailVerifiedInTx,
} from "./auth.repository";
import type { AuthRequestMeta, AuthSessionResult } from "./auth.types";
import { issueTokenPair } from "./token/token.service";

const GOOGLE_PROVIDER = "GOOGLE" as const;
const MAX_NAME_LENGTH = 100;

type LinkMode = "signin" | "explicit";

function cleanName(value: string | undefined, fallback: string): string {
    const trimmed = value?.trim();
    return (trimmed && trimmed.length > 0 ? trimmed : fallback).slice(
        0,
        MAX_NAME_LENGTH
    );
}

function normalizeProfile(profile: GoogleProfile): GoogleProfile {
    return {
        ...profile,
        providerAccountId: profile.providerAccountId.trim(),
        email: profile.email.trim().toLowerCase(),
        firstName: cleanName(profile.firstName, "Google"),
        lastName: cleanName(profile.lastName, "User"),
    };
}

function requireVerifiedGoogleEmail(profile: GoogleProfile): void {
    if (!profile.emailVerified) {
        throw new UnauthorizedError(
            "Google account email is not verified",
            "GOOGLE_EMAIL_NOT_VERIFIED"
        );
    }
}

function requireActiveUser(user: User | undefined): User {
    if (!user || !user.isActive) {
        throw new UnauthorizedError(
            "This account is not available",
            "ACCOUNT_UNAVAILABLE"
        );
    }

    return user;
}

function existingLinkConflict(mode: LinkMode): ConflictError {
    if (mode === "explicit") {
        return new ConflictError(
            "A Google account is already linked",
            "GOOGLE_ALREADY_LINKED"
        );
    }

    return new ConflictError(
        "This account is already linked to another Google identity",
        "GOOGLE_ACCOUNT_CONFLICT"
    );
}

async function issueGoogleSession(
    user: User | undefined,
    meta: AuthRequestMeta
): Promise<AuthSessionResult> {
    const active = requireActiveUser(user);
    const tokens = await issueTokenPair(active.id, meta);

    return {
        ...tokens,
        user: toSafeUser(active),
    };
}

async function recoverLinkConflict(
    userId: string,
    profile: GoogleProfile,
    mode: LinkMode
): Promise<User> {
    const bySubject = await findOAuthAccount(
        GOOGLE_PROVIDER,
        profile.providerAccountId
    );

    if (bySubject) {
        if (bySubject.userId !== userId) {
            throw new ConflictError(
                "This Google account is linked to another user",
                "GOOGLE_ACCOUNT_CONFLICT"
            );
        }

        return requireActiveUser(await findUserById(userId));
    }

    const forUser = await findOAuthAccountForUser(userId, GOOGLE_PROVIDER);

    if (forUser) {
        if (forUser.providerAccountId === profile.providerAccountId) {
            return requireActiveUser(await findUserById(userId));
        }

        throw existingLinkConflict(mode);
    }

    throw new ConflictError(
        "Could not link the Google account; please retry",
        "GOOGLE_ACCOUNT_CONFLICT"
    );
}

async function linkGoogleToUser(
    userId: string,
    profile: GoogleProfile,
    mode: LinkMode,
    meta: AuthRequestMeta
): Promise<User> {
    const bySubject = await findOAuthAccount(
        GOOGLE_PROVIDER,
        profile.providerAccountId
    );

    if (bySubject) {
        if (bySubject.userId !== userId) {
            throw new ConflictError(
                "This Google account is linked to another user",
                "GOOGLE_ACCOUNT_CONFLICT"
            );
        }

        return requireActiveUser(await findUserById(userId));
    }

    const forUser = await findOAuthAccountForUser(userId, GOOGLE_PROVIDER);

    if (forUser) {
        if (forUser.providerAccountId === profile.providerAccountId) {
            return requireActiveUser(await findUserById(userId));
        }

        throw existingLinkConflict(mode);
    }

    try {
        return await db.transaction(async (tx) => {
            await lockUserInTx(tx, userId);
            const locked = requireActiveUser(
                await findUserByIdInTx(tx, userId)
            );
            const account = await createOAuthAccountInTx(tx, {
                userId,
                provider: GOOGLE_PROVIDER,
                providerAccountId: profile.providerAccountId,
            });
            const updated = locked.isEmailVerified
                ? locked
                : await setUserEmailVerifiedInTx(tx, userId);

            if (!updated) {
                throw new Error("User update returned no row");
            }

            await writeAuditLog(
                {
                    action: "auth.google.linked",
                    actorUserId: userId,
                    entityType: "oauth_account",
                    entityId: account?.id ?? null,
                    metadata: { provider: GOOGLE_PROVIDER },
                },
                {
                    tx,
                    ipAddress: meta.ipAddress,
                    userAgent: meta.userAgent,
                }
            );

            return updated;
        });
    } catch (error) {
        if (!isUniqueViolation(error)) {
            throw error;
        }

        return recoverLinkConflict(userId, profile, mode);
    }
}

async function recoverGoogleSignIn(
    profile: GoogleProfile,
    meta: AuthRequestMeta
): Promise<User> {
    const bySubject = await findOAuthAccount(
        GOOGLE_PROVIDER,
        profile.providerAccountId
    );

    if (bySubject) {
        return requireActiveUser(await findUserById(bySubject.userId));
    }

    const byEmail = await findUserByEmail(profile.email);

    if (byEmail) {
        const active = requireActiveUser(byEmail);

        if (!active.isEmailVerified) {
            throw new ConflictError(
                "An unverified account already uses this email",
                "GOOGLE_ACCOUNT_CONFLICT"
            );
        }

        return linkGoogleToUser(active.id, profile, "signin", meta);
    }

    throw new ConflictError(
        "Google sign-in conflicted with another request; please retry",
        "GOOGLE_ACCOUNT_CONFLICT"
    );
}

async function createGoogleUser(
    profile: GoogleProfile,
    meta: AuthRequestMeta
): Promise<User> {
    try {
        return await db.transaction(async (tx) => {
            const user = await createUserInTx(tx, {
                firstName: profile.firstName,
                lastName: profile.lastName,
                email: profile.email,
                passwordHash: null,
                phone: null,
                isEmailVerified: true,
            });

            if (!user) {
                throw new Error("User insert returned no row");
            }

            const account = await createOAuthAccountInTx(tx, {
                userId: user.id,
                provider: GOOGLE_PROVIDER,
                providerAccountId: profile.providerAccountId,
            });

            await writeAuditLog(
                {
                    action: "auth.google.signup",
                    actorUserId: user.id,
                    entityType: "oauth_account",
                    entityId: account?.id ?? null,
                    metadata: { provider: GOOGLE_PROVIDER },
                },
                {
                    tx,
                    ipAddress: meta.ipAddress,
                    userAgent: meta.userAgent,
                }
            );

            return user;
        });
    } catch (error) {
        if (!isUniqueViolation(error)) {
            throw error;
        }

        return recoverGoogleSignIn(profile, meta);
    }
}

export async function signInWithGoogle(
    idToken: string,
    meta: AuthRequestMeta = {}
): Promise<AuthSessionResult> {
    const profile = normalizeProfile(await verifyGoogleIdToken(idToken));
    requireVerifiedGoogleEmail(profile);

    const bySubject = await findOAuthAccount(
        GOOGLE_PROVIDER,
        profile.providerAccountId
    );

    if (bySubject) {
        return issueGoogleSession(await findUserById(bySubject.userId), meta);
    }

    const byEmail = await findUserByEmail(profile.email);

    if (byEmail) {
        const active = requireActiveUser(byEmail);

        if (!active.isEmailVerified) {
            throw new ConflictError(
                "An unverified account already uses this email",
                "GOOGLE_ACCOUNT_CONFLICT"
            );
        }

        const linked = await linkGoogleToUser(
            active.id,
            profile,
            "signin",
            meta
        );

        return issueGoogleSession(linked, meta);
    }

    const created = await createGoogleUser(profile, meta);

    return issueGoogleSession(created, meta);
}

export async function linkGoogleAccount(
    userId: string,
    idToken: string,
    meta: AuthRequestMeta = {}
): Promise<SafeUser> {
    const profile = normalizeProfile(await verifyGoogleIdToken(idToken));
    requireVerifiedGoogleEmail(profile);

    const user = requireActiveUser(await findUserById(userId));

    if (profile.email !== user.email.trim().toLowerCase()) {
        throw new ConflictError(
            "Google email does not match this account",
            "GOOGLE_EMAIL_MISMATCH"
        );
    }

    const linked = await linkGoogleToUser(user.id, profile, "explicit", meta);

    return toSafeUser(linked);
}

export async function unlinkGoogleAccount(
    userId: string,
    meta: AuthRequestMeta = {}
): Promise<void> {
    const user = requireActiveUser(await findUserById(userId));

    if (!user.passwordHash) {
        throw new ConflictError(
            "Set a password before unlinking Google",
            "GOOGLE_ONLY_CREDENTIAL"
        );
    }

    await db.transaction(async (tx) => {
        const account = await deleteOAuthAccountInTx(
            tx,
            userId,
            GOOGLE_PROVIDER
        );

        if (!account) {
            throw new NotFoundError(
                "Google account is not linked",
                "GOOGLE_NOT_LINKED"
            );
        }

        await writeAuditLog(
            {
                action: "auth.google.unlinked",
                actorUserId: userId,
                entityType: "oauth_account",
                entityId: account.id,
                metadata: { provider: GOOGLE_PROVIDER },
            },
            {
                tx,
                ipAddress: meta.ipAddress,
                userAgent: meta.userAgent,
            }
        );
    });
}
