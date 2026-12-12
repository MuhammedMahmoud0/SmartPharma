import { db } from "../../db";
import type { PharmacyMembership } from "../../db/schema";
import type { Transaction } from "../../db/types";
import {
    ConflictError,
    ForbiddenError,
    NotFoundError,
} from "../../errors/custom.error";
import { writeAuditLog } from "../../lib/audit";
import type { PharmacyRole } from "../../types/auth.types";
import type { AuthRequestMeta } from "../auth/auth.types";
import { revokePendingInvitationsForInviterInTx } from "../invitations/invitations.service";
import {
    canAssignRole,
    canInvite,
    canManageMembership,
} from "./members.constants";
import {
    countOtherActiveOwnersInTx,
    deleteMembershipInTx,
    findMembershipByIdForUpdateInTx,
    findMembershipForActorInTx,
    findMembershipForUserForUpdateInTx,
    findUserByIdInTx,
    listMembersWithUsers,
    lockPharmacyForMembershipChangeInTx,
    updateMembershipInTx,
} from "./members.repository";
import type { MemberUser, PublicMember } from "./members.types";
import type { ChangeMemberRoleInput } from "./members.validation";

interface MemberMutationArgs {
    pharmacyId: string;
    membershipId: string;
    actorUserId: string;
    meta?: AuthRequestMeta;
}

interface ChangeMemberRoleArgs extends MemberMutationArgs {
    input: ChangeMemberRoleInput;
}

interface LeavePharmacyArgs {
    pharmacyId: string;
    actorUserId: string;
    meta?: AuthRequestMeta;
}

function toPublicMember(
    membership: PharmacyMembership,
    user: MemberUser
): PublicMember {
    return {
        id: membership.id,
        userId: membership.userId,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        role: membership.role,
        status: membership.status,
        createdAt: membership.createdAt,
        updatedAt: membership.updatedAt,
    };
}

function auditContext(meta: AuthRequestMeta = {}) {
    return {
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
    };
}

async function lockActivePharmacyInTx(tx: Transaction, pharmacyId: string) {
    const pharmacy = await lockPharmacyForMembershipChangeInTx(tx, pharmacyId);

    if (!pharmacy) {
        throw new NotFoundError("Pharmacy not found", "PHARMACY_NOT_FOUND");
    }

    if (pharmacy.status !== "ACTIVE") {
        throw new ForbiddenError(
            "This pharmacy is not active",
            "PHARMACY_NOT_ACTIVE"
        );
    }

    return pharmacy;
}

/**
 * Re-reads the actor inside the transaction, after the pharmacy lock, so a
 * concurrent demotion or suspension cannot be bypassed with a stale role.
 */
async function requireActiveActorInTx(
    tx: Transaction,
    pharmacyId: string,
    actorUserId: string
): Promise<PharmacyRole> {
    const membership = await findMembershipForActorInTx(
        tx,
        actorUserId,
        pharmacyId
    );

    if (!membership) {
        throw new ForbiddenError(
            "You do not have access to this pharmacy",
            "TENANT_ACCESS_DENIED"
        );
    }

    if (membership.status !== "ACTIVE") {
        throw new ForbiddenError(
            "Your membership in this pharmacy is not active",
            "MEMBERSHIP_NOT_ACTIVE"
        );
    }

    return membership.role;
}

async function loadTargetInTx(
    tx: Transaction,
    membershipId: string,
    pharmacyId: string
): Promise<{ membership: PharmacyMembership; user: MemberUser }> {
    const membership = await findMembershipByIdForUpdateInTx(
        tx,
        membershipId,
        pharmacyId
    );

    if (!membership) {
        throw new NotFoundError("Member not found", "MEMBER_NOT_FOUND");
    }

    const user = await findUserByIdInTx(tx, membership.userId);

    if (!user) {
        throw new NotFoundError("Member not found", "MEMBER_NOT_FOUND");
    }

    return { membership, user };
}

async function assertNotLastOwnerInTx(
    tx: Transaction,
    pharmacyId: string,
    membership: PharmacyMembership,
    message: string
) {
    if (membership.role !== "OWNER" || membership.status !== "ACTIVE") {
        return;
    }

    const otherOwners = await countOtherActiveOwnersInTx(
        tx,
        pharmacyId,
        membership.id
    );

    if (otherOwners === 0) {
        throw new ConflictError(message, "LAST_OWNER_PROTECTED");
    }
}

export async function listMembersForPharmacy(
    pharmacyId: string
): Promise<PublicMember[]> {
    return listMembersWithUsers(pharmacyId);
}

export async function changeMemberRole(
    args: ChangeMemberRoleArgs
): Promise<PublicMember> {
    const { pharmacyId, membershipId, actorUserId, input, meta = {} } = args;

    return db.transaction(async (tx) => {
        await lockActivePharmacyInTx(tx, pharmacyId);
        const actorRole = await requireActiveActorInTx(
            tx,
            pharmacyId,
            actorUserId
        );
        const { membership, user } = await loadTargetInTx(
            tx,
            membershipId,
            pharmacyId
        );

        if (!canManageMembership(actorRole, membership.role)) {
            throw new ForbiddenError(
                "Your role does not allow this action",
                "ROLE_FORBIDDEN"
            );
        }

        if (membership.role === input.role) {
            return toPublicMember(membership, user);
        }

        if (!canAssignRole(actorRole, input.role)) {
            throw new ForbiddenError(
                "Your role does not allow this action",
                "ROLE_FORBIDDEN"
            );
        }

        await assertNotLastOwnerInTx(
            tx,
            pharmacyId,
            membership,
            "The last owner cannot be demoted"
        );

        const previousRole = membership.role;
        const updated = await updateMembershipInTx(tx, membership.id, {
            role: input.role,
        });

        if (!updated) {
            throw new Error("Failed to update membership role");
        }

        if (canInvite(previousRole) && !canInvite(updated.role)) {
            await revokePendingInvitationsForInviterInTx(tx, {
                pharmacyId,
                inviterUserId: membership.userId,
                revokedByUserId: actorUserId,
                actorUserId,
                meta,
            });
        }

        await writeAuditLog(
            {
                action: "membership.role_changed",
                actorUserId,
                pharmacyId,
                entityType: "pharmacy_membership",
                entityId: membership.id,
                metadata: {
                    actorUserId,
                    targetUserId: membership.userId,
                    targetEmail: user.email,
                    previousRole,
                    newRole: updated.role,
                },
            },
            { tx, ...auditContext(meta) }
        );

        return toPublicMember(updated, user);
    });
}

export async function suspendMember(
    args: MemberMutationArgs
): Promise<PublicMember> {
    const { pharmacyId, membershipId, actorUserId, meta = {} } = args;

    return db.transaction(async (tx) => {
        await lockActivePharmacyInTx(tx, pharmacyId);
        const actorRole = await requireActiveActorInTx(
            tx,
            pharmacyId,
            actorUserId
        );
        const { membership, user } = await loadTargetInTx(
            tx,
            membershipId,
            pharmacyId
        );

        if (!canManageMembership(actorRole, membership.role)) {
            throw new ForbiddenError(
                "Your role does not allow this action",
                "ROLE_FORBIDDEN"
            );
        }

        if (membership.status === "SUSPENDED") {
            throw new ConflictError(
                "Membership is already suspended",
                "MEMBERSHIP_ALREADY_SUSPENDED"
            );
        }

        if (membership.status !== "ACTIVE") {
            throw new ConflictError(
                "Only active members can be suspended",
                "MEMBERSHIP_NOT_ACTIVE"
            );
        }

        await assertNotLastOwnerInTx(
            tx,
            pharmacyId,
            membership,
            "The last owner cannot be suspended"
        );

        const updated = await updateMembershipInTx(tx, membership.id, {
            status: "SUSPENDED",
        });

        if (!updated) {
            throw new Error("Failed to suspend membership");
        }

        await revokePendingInvitationsForInviterInTx(tx, {
            pharmacyId,
            inviterUserId: membership.userId,
            revokedByUserId: actorUserId,
            actorUserId,
            meta,
        });

        await writeAuditLog(
            {
                action: "membership.suspended",
                actorUserId,
                pharmacyId,
                entityType: "pharmacy_membership",
                entityId: membership.id,
                metadata: {
                    actorUserId,
                    targetUserId: membership.userId,
                    targetEmail: user.email,
                    role: membership.role,
                },
            },
            { tx, ...auditContext(meta) }
        );

        return toPublicMember(updated, user);
    });
}

export async function reactivateMember(
    args: MemberMutationArgs
): Promise<PublicMember> {
    const { pharmacyId, membershipId, actorUserId, meta = {} } = args;

    return db.transaction(async (tx) => {
        await lockActivePharmacyInTx(tx, pharmacyId);
        const actorRole = await requireActiveActorInTx(
            tx,
            pharmacyId,
            actorUserId
        );
        const { membership, user } = await loadTargetInTx(
            tx,
            membershipId,
            pharmacyId
        );

        if (!canManageMembership(actorRole, membership.role)) {
            throw new ForbiddenError(
                "Your role does not allow this action",
                "ROLE_FORBIDDEN"
            );
        }

        if (membership.status !== "SUSPENDED") {
            throw new ConflictError(
                "Membership is not suspended",
                "MEMBERSHIP_NOT_SUSPENDED"
            );
        }

        const updated = await updateMembershipInTx(tx, membership.id, {
            status: "ACTIVE",
        });

        if (!updated) {
            throw new Error("Failed to reactivate membership");
        }

        await writeAuditLog(
            {
                action: "membership.reactivated",
                actorUserId,
                pharmacyId,
                entityType: "pharmacy_membership",
                entityId: membership.id,
                metadata: {
                    actorUserId,
                    targetUserId: membership.userId,
                    targetEmail: user.email,
                    role: membership.role,
                },
            },
            { tx, ...auditContext(meta) }
        );

        return toPublicMember(updated, user);
    });
}

export async function removeMember(args: MemberMutationArgs): Promise<void> {
    const { pharmacyId, membershipId, actorUserId, meta = {} } = args;

    await db.transaction(async (tx) => {
        await lockActivePharmacyInTx(tx, pharmacyId);
        const actorRole = await requireActiveActorInTx(
            tx,
            pharmacyId,
            actorUserId
        );
        const { membership, user } = await loadTargetInTx(
            tx,
            membershipId,
            pharmacyId
        );

        if (!canManageMembership(actorRole, membership.role)) {
            throw new ForbiddenError(
                "Your role does not allow this action",
                "ROLE_FORBIDDEN"
            );
        }

        await assertNotLastOwnerInTx(
            tx,
            pharmacyId,
            membership,
            "The last owner cannot be removed"
        );

        await revokePendingInvitationsForInviterInTx(tx, {
            pharmacyId,
            inviterUserId: membership.userId,
            revokedByUserId: actorUserId,
            actorUserId,
            meta,
        });

        const removed = await deleteMembershipInTx(
            tx,
            membership.id,
            pharmacyId
        );

        if (!removed) {
            throw new NotFoundError("Member not found", "MEMBER_NOT_FOUND");
        }

        await writeAuditLog(
            {
                action: "membership.removed",
                actorUserId,
                pharmacyId,
                entityType: "pharmacy_membership",
                entityId: membership.id,
                metadata: {
                    actorUserId,
                    targetUserId: membership.userId,
                    targetEmail: user.email,
                    role: membership.role,
                    status: membership.status,
                },
            },
            { tx, ...auditContext(meta) }
        );
    });
}

export async function leavePharmacy(args: LeavePharmacyArgs): Promise<void> {
    const { pharmacyId, actorUserId, meta = {} } = args;

    await db.transaction(async (tx) => {
        await lockActivePharmacyInTx(tx, pharmacyId);

        const membership = await findMembershipForUserForUpdateInTx(
            tx,
            actorUserId,
            pharmacyId
        );

        if (!membership) {
            throw new NotFoundError("Membership not found", "MEMBER_NOT_FOUND");
        }

        const user = await findUserByIdInTx(tx, membership.userId);

        if (!user) {
            throw new NotFoundError("Member not found", "MEMBER_NOT_FOUND");
        }

        if (membership.status !== "ACTIVE") {
            throw new ForbiddenError(
                "Your membership in this pharmacy is not active",
                "MEMBERSHIP_NOT_ACTIVE"
            );
        }

        await assertNotLastOwnerInTx(
            tx,
            pharmacyId,
            membership,
            "The last owner cannot leave the pharmacy"
        );

        await revokePendingInvitationsForInviterInTx(tx, {
            pharmacyId,
            inviterUserId: actorUserId,
            revokedByUserId: null,
            actorUserId,
            meta,
        });

        const removed = await deleteMembershipInTx(
            tx,
            membership.id,
            pharmacyId
        );

        if (!removed) {
            throw new NotFoundError("Membership not found", "MEMBER_NOT_FOUND");
        }

        await writeAuditLog(
            {
                action: "membership.left",
                actorUserId,
                pharmacyId,
                entityType: "pharmacy_membership",
                entityId: membership.id,
                metadata: {
                    actorUserId,
                    targetUserId: membership.userId,
                    targetEmail: user.email,
                    role: membership.role,
                    status: membership.status,
                },
            },
            { tx, ...auditContext(meta) }
        );
    });
}
