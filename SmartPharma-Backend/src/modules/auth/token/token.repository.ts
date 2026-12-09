import { and, desc, eq, gt, isNull, ne } from "drizzle-orm";
import { db } from "../../../db";
import { refreshTokens } from "../../../db/schema";
import type { Transaction } from "../../../db/types";

export interface CreateRefreshTokenInput {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    userAgent?: string | null;
    ipAddress?: string | null;
}

function toInsertValues(input: CreateRefreshTokenInput) {
    return {
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        userAgent: input.userAgent ?? null,
        ipAddress: input.ipAddress ?? null,
        lastUsedAt: new Date(),
    };
}

export async function createRefreshToken(input: CreateRefreshTokenInput) {
    const [token] = await db
        .insert(refreshTokens)
        .values(toInsertValues(input))
        .returning({ id: refreshTokens.id });

    return token;
}

export async function insertRefreshToken(
    tx: Transaction,
    input: CreateRefreshTokenInput
) {
    const [token] = await tx
        .insert(refreshTokens)
        .values(toInsertValues(input))
        .returning({ id: refreshTokens.id });

    return token;
}

export async function findRefreshTokenForUpdate(
    tx: Transaction,
    tokenHash: string
) {
    const [token] = await tx
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, tokenHash))
        .limit(1)
        .for("update");

    return token;
}

export async function revokeTokenForRotation(
    tx: Transaction,
    id: string,
    revokedAt: Date,
    replacedByTokenId: string
) {
    await tx
        .update(refreshTokens)
        .set({ revokedAt, replacedByTokenId, lastUsedAt: revokedAt })
        .where(eq(refreshTokens.id, id));
}

export async function revokeRefreshToken(
    tx: Transaction,
    id: string,
    revokedAt: Date
) {
    await tx
        .update(refreshTokens)
        .set({ revokedAt })
        .where(eq(refreshTokens.id, id));
}

export async function revokeAllUserTokens(
    tx: Transaction,
    userId: string,
    revokedAt: Date
) {
    await tx
        .update(refreshTokens)
        .set({ revokedAt })
        .where(
            and(
                eq(refreshTokens.userId, userId),
                isNull(refreshTokens.revokedAt)
            )
        );
}

export async function revokeTokenByHash(tokenHash: string, revokedAt: Date) {
    await db
        .update(refreshTokens)
        .set({ revokedAt })
        .where(
            and(
                eq(refreshTokens.tokenHash, tokenHash),
                isNull(refreshTokens.revokedAt)
            )
        );
}

export async function revokeAllTokensForUser(userId: string, revokedAt: Date) {
    await db
        .update(refreshTokens)
        .set({ revokedAt })
        .where(
            and(
                eq(refreshTokens.userId, userId),
                isNull(refreshTokens.revokedAt)
            )
        );
}

export async function revokeOtherUserTokens(
    tx: Transaction,
    userId: string,
    keepTokenHash: string | null,
    revokedAt: Date
) {
    await tx
        .update(refreshTokens)
        .set({ revokedAt })
        .where(
            and(
                eq(refreshTokens.userId, userId),
                isNull(refreshTokens.revokedAt),
                keepTokenHash
                    ? ne(refreshTokens.tokenHash, keepTokenHash)
                    : undefined
            )
        );
}

export async function listActiveSessions(userId: string) {
    return db
        .select({
            id: refreshTokens.id,
            tokenHash: refreshTokens.tokenHash,
            userAgent: refreshTokens.userAgent,
            ipAddress: refreshTokens.ipAddress,
            createdAt: refreshTokens.createdAt,
            lastUsedAt: refreshTokens.lastUsedAt,
            expiresAt: refreshTokens.expiresAt,
        })
        .from(refreshTokens)
        .where(
            and(
                eq(refreshTokens.userId, userId),
                isNull(refreshTokens.revokedAt),
                gt(refreshTokens.expiresAt, new Date())
            )
        )
        .orderBy(desc(refreshTokens.createdAt));
}

export async function revokeSessionForUser(
    id: string,
    userId: string,
    revokedAt: Date
) {
    const [row] = await db
        .update(refreshTokens)
        .set({ revokedAt })
        .where(
            and(
                eq(refreshTokens.id, id),
                eq(refreshTokens.userId, userId),
                isNull(refreshTokens.revokedAt)
            )
        )
        .returning({ tokenHash: refreshTokens.tokenHash });

    return row;
}
