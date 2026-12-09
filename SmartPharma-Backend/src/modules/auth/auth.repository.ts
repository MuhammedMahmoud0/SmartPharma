import { eq } from "drizzle-orm";
import { db } from "../../db";
import type { Transaction } from "../../db/types";
import {
    pharmacies,
    pharmacyMemberships,
    users,
    type NewUser,
} from "../../db/schema";
import type { UserMembership } from "./auth.types";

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
