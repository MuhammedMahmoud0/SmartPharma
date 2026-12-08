import { env } from "../../../config/env";
import { db } from "../../../db";
import { UnauthorizedError } from "../../../errors/custom.error";
import { writeAuditLog } from "../../../lib/audit";
import { signAccessToken } from "../../../lib/jwt";
import {
    generateRefreshToken,
    hashRefreshToken,
} from "../../../lib/refresh-token";
import {
    IssuedTokens,
    RotatedTokens,
    UserSession,
    RotationOutcome,
} from "./token.types";
import { toSafeUser } from "../auth.mapper";
import { findUserByIdInTx } from "../auth.repository";
import type { AuthRequestMeta } from "../auth.types";
import {
    createRefreshToken,
    findRefreshTokenForUpdate,
    insertRefreshToken,
    listActiveSessions,
    revokeAllTokensForUser,
    revokeAllUserTokens,
    revokeRefreshToken,
    revokeSessionForUser,
    revokeTokenByHash,
    revokeTokenForRotation,
} from "./token.repository";

export async function issueTokenPair(
    userId: string,
    meta: AuthRequestMeta = {}
): Promise<IssuedTokens> {
    const refreshToken = generateRefreshToken();
    const refreshTokenExpiresAt = new Date(
        Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000
    );

    await createRefreshToken({
        userId,
        tokenHash: hashRefreshToken(refreshToken),
        expiresAt: refreshTokenExpiresAt,
        userAgent: meta.userAgent,
        ipAddress: meta.ipAddress,
    });

    return {
        accessToken: signAccessToken(userId),
        refreshToken,
        refreshTokenExpiresAt,
    };
}

export async function rotateRefreshToken(
    rawToken: string,
    meta: AuthRequestMeta = {}
): Promise<RotatedTokens> {
    const tokenHash = hashRefreshToken(rawToken);
    const now = new Date();

    const outcome = await db.transaction(
        async (tx): Promise<RotationOutcome> => {
            const token = await findRefreshTokenForUpdate(tx, tokenHash);

            if (!token) {
                return { type: "invalid" };
            }

            if (token.revokedAt) {
                if (token.replacedByTokenId) {
                    await revokeAllUserTokens(tx, token.userId, now);
                    await writeAuditLog(
                        {
                            action: "auth.refresh.reuse_detected",
                            actorUserId: token.userId,
                            entityType: "refresh_token",
                            entityId: token.id,
                            metadata: { reason: "reuse_detected" },
                        },
                        {
                            tx,
                            ipAddress: meta.ipAddress,
                            userAgent: meta.userAgent,
                        }
                    );

                    return { type: "reuse" };
                }

                return { type: "invalid" };
            }

            if (token.expiresAt.getTime() <= now.getTime()) {
                await revokeRefreshToken(tx, token.id, now);
                return { type: "expired" };
            }

            const user = await findUserByIdInTx(tx, token.userId);
            if (!user || !user.isActive) {
                await revokeAllUserTokens(tx, token.userId, now);
                return { type: "inactive" };
            }

            const refreshToken = generateRefreshToken();
            const refreshTokenExpiresAt = new Date(
                now.getTime() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000
            );
            const newToken = await insertRefreshToken(tx, {
                userId: token.userId,
                tokenHash: hashRefreshToken(refreshToken),
                expiresAt: refreshTokenExpiresAt,
                userAgent: meta.userAgent,
                ipAddress: meta.ipAddress,
            });

            if (!newToken) {
                throw new Error("Refresh token insert returned no row");
            }

            await revokeTokenForRotation(tx, token.id, now, newToken.id);

            return {
                type: "rotated",
                tokens: {
                    accessToken: signAccessToken(token.userId),
                    refreshToken,
                    refreshTokenExpiresAt,
                },
                user: toSafeUser(user),
            };
        }
    );

    switch (outcome.type) {
        case "rotated":
            return { ...outcome.tokens, user: outcome.user };
        case "reuse":
            throw new UnauthorizedError(
                "Refresh token reuse detected",
                "REFRESH_TOKEN_REUSE"
            );
        case "expired":
            throw new UnauthorizedError(
                "Refresh token expired",
                "REFRESH_TOKEN_EXPIRED"
            );
        case "inactive":
            throw new UnauthorizedError(
                "This account is not available",
                "ACCOUNT_UNAVAILABLE"
            );
        case "invalid":
            throw new UnauthorizedError(
                "Invalid refresh token",
                "INVALID_REFRESH_TOKEN"
            );
    }
}

export async function listUserSessions(
    userId: string,
    currentRawToken?: string
): Promise<UserSession[]> {
    const rows = await listActiveSessions(userId);
    const currentHash = currentRawToken
        ? hashRefreshToken(currentRawToken)
        : null;

    return rows.map(({ tokenHash, ...session }) => ({
        ...session,
        isCurrent: currentHash !== null && tokenHash === currentHash,
    }));
}

export async function revokeRefreshTokenByRawToken(
    rawToken: string
): Promise<void> {
    await revokeTokenByHash(hashRefreshToken(rawToken), new Date());
}

export async function revokeAllSessionsForUser(userId: string): Promise<void> {
    await revokeAllTokensForUser(userId, new Date());
}

export async function revokeUserSession(
    userId: string,
    sessionId: string
): Promise<{ tokenHash: string } | null> {
    return revokeSessionForUser(sessionId, userId, new Date());
}
