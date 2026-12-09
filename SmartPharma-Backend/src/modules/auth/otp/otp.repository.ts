import { and, eq, isNull, sql } from "drizzle-orm";
import { otpCodes } from "../../../db/schema";
import type { Transaction } from "../../../db/types";
import type { OtpPurpose } from "../auth.types";

export interface OtpValues {
    codeHash: string;
    expiresAt: Date;
    createdAt: Date;
}

export interface CreateOtpInput extends OtpValues {
    userId: string;
    purpose: OtpPurpose;
}

export async function findActiveOtpForUpdate(
    tx: Transaction,
    userId: string,
    purpose: OtpPurpose
) {
    const [otp] = await tx
        .select()
        .from(otpCodes)
        .where(
            and(
                eq(otpCodes.userId, userId),
                eq(otpCodes.purpose, purpose),
                isNull(otpCodes.consumedAt)
            )
        )
        .limit(1)
        .for("update");

    return otp;
}

export async function insertOtp(tx: Transaction, input: CreateOtpInput) {
    const [otp] = await tx
        .insert(otpCodes)
        .values({
            userId: input.userId,
            purpose: input.purpose,
            codeHash: input.codeHash,
            expiresAt: input.expiresAt,
            createdAt: input.createdAt,
        })
        .returning({ id: otpCodes.id });

    return otp;
}

export async function updateOtp(
    tx: Transaction,
    id: string,
    values: OtpValues
) {
    await tx
        .update(otpCodes)
        .set({
            codeHash: values.codeHash,
            expiresAt: values.expiresAt,
            createdAt: values.createdAt,
            attempts: 0,
        })
        .where(eq(otpCodes.id, id));
}

export async function incrementOtpAttempts(
    tx: Transaction,
    id: string
): Promise<number> {
    const [otp] = await tx
        .update(otpCodes)
        .set({ attempts: sql`${otpCodes.attempts} + 1` })
        .where(eq(otpCodes.id, id))
        .returning({ attempts: otpCodes.attempts });

    return otp?.attempts ?? 0;
}

export async function deleteOtp(tx: Transaction, id: string) {
    await tx.delete(otpCodes).where(eq(otpCodes.id, id));
}
