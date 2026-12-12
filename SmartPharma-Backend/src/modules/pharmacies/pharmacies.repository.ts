import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db";
import type { Transaction } from "../../db/types";
import {
    pharmacies,
    pharmacyMemberships,
    users,
    type NewPharmacy,
    type NewPharmacyMembership,
} from "../../db/schema";

export async function insertPharmacyInTx(tx: Transaction, data: NewPharmacy) {
    const [pharmacy] = await tx.insert(pharmacies).values(data).returning();

    return pharmacy;
}

export async function insertMembershipInTx(
    tx: Transaction,
    data: NewPharmacyMembership
) {
    const [membership] = await tx
        .insert(pharmacyMemberships)
        .values(data)
        .returning();

    return membership;
}

export async function lockUserForPharmacyCreationInTx(
    tx: Transaction,
    userId: string
) {
    const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
        .for("update");

    return user;
}

export async function countPendingOwnerPharmaciesInTx(
    tx: Transaction,
    userId: string
) {
    const [row] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(pharmacies)
        .innerJoin(
            pharmacyMemberships,
            eq(pharmacies.id, pharmacyMemberships.pharmacyId)
        )
        .where(
            and(
                eq(pharmacyMemberships.userId, userId),
                eq(pharmacyMemberships.role, "OWNER"),
                eq(pharmacies.status, "PENDING")
            )
        );

    return row?.count ?? 0;
}

export async function findActiveOwnerMembershipInTx(
    tx: Transaction,
    userId: string,
    pharmacyId: string
) {
    const [membership] = await tx
        .select({ id: pharmacyMemberships.id })
        .from(pharmacyMemberships)
        .where(
            and(
                eq(pharmacyMemberships.userId, userId),
                eq(pharmacyMemberships.pharmacyId, pharmacyId),
                eq(pharmacyMemberships.role, "OWNER"),
                eq(pharmacyMemberships.status, "ACTIVE")
            )
        )
        .limit(1);

    return membership;
}

export async function findPharmacyByIdInTx(
    tx: Transaction,
    pharmacyId: string
) {
    const [pharmacy] = await tx
        .select()
        .from(pharmacies)
        .where(eq(pharmacies.id, pharmacyId))
        .limit(1);

    return pharmacy;
}

export async function resubmitRejectedPharmacyInTx(
    tx: Transaction,
    pharmacyId: string,
    data: Partial<NewPharmacy>
) {
    const [pharmacy] = await tx
        .update(pharmacies)
        .set(data)
        .where(
            and(
                eq(pharmacies.id, pharmacyId),
                eq(pharmacies.status, "REJECTED")
            )
        )
        .returning();

    return pharmacy;
}

export async function findPharmaciesForUser(userId: string) {
    return db
        .select({
            pharmacy: pharmacies,
            membership: pharmacyMemberships,
        })
        .from(pharmacyMemberships)
        .innerJoin(
            pharmacies,
            eq(pharmacies.id, pharmacyMemberships.pharmacyId)
        )
        .where(eq(pharmacyMemberships.userId, userId))
        .orderBy(desc(pharmacyMemberships.createdAt));
}

export async function updatePharmacy(
    pharmacyId: string,
    data: Partial<NewPharmacy>
) {
    const [pharmacy] = await db
        .update(pharmacies)
        .set(data)
        .where(eq(pharmacies.id, pharmacyId))
        .returning();

    return pharmacy;
}
