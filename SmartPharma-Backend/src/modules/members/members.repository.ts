import { and, asc, eq, ne, sql } from "drizzle-orm";
import { db } from "../../db";
import type { Transaction } from "../../db/types";
import {
    pharmacies,
    pharmacyMemberships,
    users,
    type NewPharmacyMembership,
} from "../../db/schema";
import type { MemberUser, PublicMember } from "./members.types";

export async function lockPharmacyForMembershipChangeInTx(
    tx: Transaction,
    pharmacyId: string
) {
    const [pharmacy] = await tx
        .select({ id: pharmacies.id, status: pharmacies.status })
        .from(pharmacies)
        .where(eq(pharmacies.id, pharmacyId))
        .limit(1)
        .for("update");

    return pharmacy;
}

export async function findMembershipByIdForUpdateInTx(
    tx: Transaction,
    membershipId: string,
    pharmacyId: string
) {
    const [membership] = await tx
        .select()
        .from(pharmacyMemberships)
        .where(
            and(
                eq(pharmacyMemberships.id, membershipId),
                eq(pharmacyMemberships.pharmacyId, pharmacyId)
            )
        )
        .limit(1)
        .for("update");

    return membership;
}

export async function findMembershipForUserForUpdateInTx(
    tx: Transaction,
    userId: string,
    pharmacyId: string
) {
    const [membership] = await tx
        .select()
        .from(pharmacyMemberships)
        .where(
            and(
                eq(pharmacyMemberships.userId, userId),
                eq(pharmacyMemberships.pharmacyId, pharmacyId)
            )
        )
        .limit(1)
        .for("update");

    return membership;
}

export async function findMembershipForActorInTx(
    tx: Transaction,
    userId: string,
    pharmacyId: string
) {
    const [membership] = await tx
        .select({
            id: pharmacyMemberships.id,
            role: pharmacyMemberships.role,
            status: pharmacyMemberships.status,
        })
        .from(pharmacyMemberships)
        .where(
            and(
                eq(pharmacyMemberships.userId, userId),
                eq(pharmacyMemberships.pharmacyId, pharmacyId)
            )
        )
        .limit(1);

    return membership;
}

export async function findUserByIdInTx(
    tx: Transaction,
    userId: string
): Promise<MemberUser | undefined> {
    const [user] = await tx
        .select({
            id: users.id,
            firstName: users.firstName,
            lastName: users.lastName,
            email: users.email,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

    return user;
}

export async function listMembersWithUsers(
    pharmacyId: string
): Promise<PublicMember[]> {
    return db
        .select({
            id: pharmacyMemberships.id,
            userId: pharmacyMemberships.userId,
            firstName: users.firstName,
            lastName: users.lastName,
            email: users.email,
            role: pharmacyMemberships.role,
            status: pharmacyMemberships.status,
            createdAt: pharmacyMemberships.createdAt,
            updatedAt: pharmacyMemberships.updatedAt,
        })
        .from(pharmacyMemberships)
        .innerJoin(users, eq(users.id, pharmacyMemberships.userId))
        .where(eq(pharmacyMemberships.pharmacyId, pharmacyId))
        .orderBy(asc(pharmacyMemberships.createdAt));
}

export async function countOtherActiveOwnersInTx(
    tx: Transaction,
    pharmacyId: string,
    membershipId: string
) {
    const [row] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(pharmacyMemberships)
        .where(
            and(
                eq(pharmacyMemberships.pharmacyId, pharmacyId),
                eq(pharmacyMemberships.role, "OWNER"),
                eq(pharmacyMemberships.status, "ACTIVE"),
                ne(pharmacyMemberships.id, membershipId)
            )
        );

    return row?.count ?? 0;
}

export async function updateMembershipInTx(
    tx: Transaction,
    membershipId: string,
    data: Partial<NewPharmacyMembership>
) {
    const [membership] = await tx
        .update(pharmacyMemberships)
        .set(data)
        .where(eq(pharmacyMemberships.id, membershipId))
        .returning();

    return membership;
}

export async function deleteMembershipInTx(
    tx: Transaction,
    membershipId: string,
    pharmacyId: string
) {
    const [membership] = await tx
        .delete(pharmacyMemberships)
        .where(
            and(
                eq(pharmacyMemberships.id, membershipId),
                eq(pharmacyMemberships.pharmacyId, pharmacyId)
            )
        )
        .returning();

    return membership;
}
