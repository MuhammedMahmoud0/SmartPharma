import { and, desc, eq, lte, sql } from "drizzle-orm";
import type { Transaction } from "../../db/types";
import {
    pharmacies,
    pharmacyInvitations,
    pharmacyMemberships,
    users,
    type NewPharmacyInvitation,
    type NewPharmacyMembership,
} from "../../db/schema";

export async function expireOverdueInvitationsInTx(
    tx: Transaction,
    pharmacyId: string
) {
    await tx
        .update(pharmacyInvitations)
        .set({ status: "EXPIRED" })
        .where(
            and(
                eq(pharmacyInvitations.pharmacyId, pharmacyId),
                eq(pharmacyInvitations.status, "PENDING"),
                lte(pharmacyInvitations.expiresAt, new Date())
            )
        );
}

export async function countPendingInvitationsInTx(
    tx: Transaction,
    pharmacyId: string
) {
    const [row] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(pharmacyInvitations)
        .where(
            and(
                eq(pharmacyInvitations.pharmacyId, pharmacyId),
                eq(pharmacyInvitations.status, "PENDING")
            )
        );

    return row?.count ?? 0;
}

export async function findPendingInvitationByEmailInTx(
    tx: Transaction,
    pharmacyId: string,
    email: string
) {
    const [invitation] = await tx
        .select()
        .from(pharmacyInvitations)
        .where(
            and(
                eq(pharmacyInvitations.pharmacyId, pharmacyId),
                eq(pharmacyInvitations.email, email),
                eq(pharmacyInvitations.status, "PENDING")
            )
        )
        .limit(1);

    return invitation;
}

export async function findMembershipForEmailInTx(
    tx: Transaction,
    pharmacyId: string,
    email: string
) {
    const [membership] = await tx
        .select({ id: pharmacyMemberships.id })
        .from(pharmacyMemberships)
        .innerJoin(users, eq(users.id, pharmacyMemberships.userId))
        .where(
            and(
                eq(pharmacyMemberships.pharmacyId, pharmacyId),
                sql`lower(${users.email}) = ${email}`
            )
        )
        .limit(1);

    return membership;
}

export async function insertInvitationInTx(
    tx: Transaction,
    data: NewPharmacyInvitation
) {
    const [invitation] = await tx
        .insert(pharmacyInvitations)
        .values(data)
        .returning();

    return invitation;
}

export async function listPendingInvitationsInTx(
    tx: Transaction,
    pharmacyId: string
) {
    return tx
        .select()
        .from(pharmacyInvitations)
        .where(
            and(
                eq(pharmacyInvitations.pharmacyId, pharmacyId),
                eq(pharmacyInvitations.status, "PENDING")
            )
        )
        .orderBy(desc(pharmacyInvitations.createdAt));
}

export async function findInvitationByIdForUpdateInTx(
    tx: Transaction,
    invitationId: string,
    pharmacyId: string
) {
    const [invitation] = await tx
        .select()
        .from(pharmacyInvitations)
        .where(
            and(
                eq(pharmacyInvitations.id, invitationId),
                eq(pharmacyInvitations.pharmacyId, pharmacyId)
            )
        )
        .limit(1)
        .for("update");

    return invitation;
}

export async function findInvitationByTokenHashForUpdateInTx(
    tx: Transaction,
    tokenHash: string
) {
    const [invitation] = await tx
        .select()
        .from(pharmacyInvitations)
        .where(eq(pharmacyInvitations.tokenHash, tokenHash))
        .limit(1)
        .for("update");

    return invitation;
}

export async function updateInvitationInTx(
    tx: Transaction,
    invitationId: string,
    data: Partial<NewPharmacyInvitation>
) {
    const [invitation] = await tx
        .update(pharmacyInvitations)
        .set(data)
        .where(eq(pharmacyInvitations.id, invitationId))
        .returning();

    return invitation;
}

export async function revokePendingInvitationsByInviterInTx(
    tx: Transaction,
    pharmacyId: string,
    inviterUserId: string,
    revokedByUserId: string | null
) {
    return tx
        .update(pharmacyInvitations)
        .set({
            status: "REVOKED",
            revokedAt: new Date(),
            revokedByUserId,
        })
        .where(
            and(
                eq(pharmacyInvitations.pharmacyId, pharmacyId),
                eq(pharmacyInvitations.invitedByUserId, inviterUserId),
                eq(pharmacyInvitations.status, "PENDING")
            )
        )
        .returning();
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
