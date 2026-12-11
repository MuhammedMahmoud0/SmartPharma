import { and, eq } from "drizzle-orm";
import { db } from "../../db";
import type { Transaction } from "../../db/types";
import {
    oauthAccounts,
    pharmacies,
    pharmacyMemberships,
    users,
    type NewUser,
    type OAuthAccount,
} from "../../db/schema";
import type { UserMembership } from "./auth.types";

type OAuthProvider = OAuthAccount["provider"];

export async function findUserByEmail(email: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, normalizedEmail))
        .limit(1);

    return user;
}

export async function createUser(data: NewUser) {
    const [user] = await db.insert(users).values(data).returning();

    return user;
}

export async function createUserInTx(tx: Transaction, data: NewUser) {
    const [user] = await tx.insert(users).values(data).returning();

    return user;
}

export async function findOAuthAccount(
    provider: OAuthProvider,
    providerAccountId: string
) {
    const [account] = await db
        .select()
        .from(oauthAccounts)
        .where(
            and(
                eq(oauthAccounts.provider, provider),
                eq(oauthAccounts.providerAccountId, providerAccountId)
            )
        )
        .limit(1);

    return account;
}

export async function findOAuthAccountForUser(
    userId: string,
    provider: OAuthProvider
) {
    const [account] = await db
        .select()
        .from(oauthAccounts)
        .where(
            and(
                eq(oauthAccounts.userId, userId),
                eq(oauthAccounts.provider, provider)
            )
        )
        .limit(1);

    return account;
}

export async function createOAuthAccountInTx(
    tx: Transaction,
    data: {
        userId: string;
        provider: OAuthProvider;
        providerAccountId: string;
    }
) {
    const [account] = await tx.insert(oauthAccounts).values(data).returning();

    return account;
}

export async function deleteOAuthAccountInTx(
    tx: Transaction,
    userId: string,
    provider: OAuthProvider
) {
    const [account] = await tx
        .delete(oauthAccounts)
        .where(
            and(
                eq(oauthAccounts.userId, userId),
                eq(oauthAccounts.provider, provider)
            )
        )
        .returning({ id: oauthAccounts.id });

    return account;
}

export async function setUserEmailVerifiedInTx(
    tx: Transaction,
    userId: string
) {
    const [user] = await tx
        .update(users)
        .set({ isEmailVerified: true })
        .where(eq(users.id, userId))
        .returning();

    return user;
}

export async function findUserByIdInTx(tx: Transaction, userId: string) {
    const [user] = await tx
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

    return user;
}

export async function findUserById(userId: string) {
    const [user] = await db
        .select()
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

    return user;
}

export async function lockUserInTx(tx: Transaction, userId: string) {
    await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .for("update");
}

export async function findMembershipsForUser(
    userId: string
): Promise<UserMembership[]> {
    return db
        .select({
            pharmacyId: pharmacies.id,
            name: pharmacies.name,
            slug: pharmacies.slug,
            pharmacyStatus: pharmacies.status,
            role: pharmacyMemberships.role,
            membershipStatus: pharmacyMemberships.status,
        })
        .from(pharmacyMemberships)
        .innerJoin(
            pharmacies,
            eq(pharmacies.id, pharmacyMemberships.pharmacyId)
        )
        .where(eq(pharmacyMemberships.userId, userId))
        .orderBy(pharmacies.name);
}
