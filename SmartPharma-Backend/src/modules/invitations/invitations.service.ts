import { env } from "../../config/env";
import { logger } from "../../config/logger";
import { db } from "../../db";
import type { Transaction } from "../../db/types";
import type {
    Pharmacy,
    PharmacyInvitation,
    PharmacyMembership,
} from "../../db/schema";
import {
    ConflictError,
    ForbiddenError,
    NotFoundError,
} from "../../errors/custom.error";
import { writeAuditLog } from "../../lib/audit";
import {
    getUniqueViolationConstraint,
    isUniqueViolation,
} from "../../lib/db-errors";
import { invitationEmail } from "../../lib/email-templates";
import {
    generateInvitationToken,
    hashInvitationToken,
} from "../../lib/invitation-token";
import { sendMail } from "../../lib/mailer";
import type { PharmacyRole } from "../../types/auth.types";
import type { AuthRequestMeta } from "../auth/auth.types";
import {
    canManageRole,
    MAX_PENDING_INVITATIONS_PER_PHARMACY,
} from "./invitations.constants";
import {
    countPendingInvitationsInTx,
    expireOverdueInvitationsInTx,
    findInvitationByIdForUpdateInTx,
    findInvitationByTokenHashForUpdateInTx,
    findMembershipForEmailInTx,
    findPendingInvitationByEmailInTx,
    findPharmacyByIdInTx,
    insertInvitationInTx,
    insertMembershipInTx,
    listPendingInvitationsInTx,
    revokePendingInvitationsByInviterInTx,
    updateInvitationInTx,
} from "./invitations.repository";
import type {
    AcceptedInvitationResult,
    CreatedInvitationResult,
    PublicInvitation,
} from "./invitations.types";
import type { CreateInvitationInput } from "./invitations.validation";

interface CreateInvitationArgs {
    pharmacyId: string;
    pharmacyName: string;
    actorUserId: string;
    actorName: string;
    actorRole: PharmacyRole;
    input: CreateInvitationInput;
    meta?: AuthRequestMeta;
}

interface RevokeInvitationArgs {
    pharmacyId: string;
    invitationId: string;
    actorUserId: string;
    actorRole: PharmacyRole;
    meta?: AuthRequestMeta;
}

interface AcceptInvitationArgs {
    token: string;
    inviteeUserId: string;
    inviteeEmail: string;
    meta?: AuthRequestMeta;
}

type AcceptOutcome =
    | {
          kind: "ok";
          invitation: PharmacyInvitation;
          membership: PharmacyMembership;
          pharmacy: Pharmacy;
      }
    | { kind: "not_found" }
    | { kind: "revoked" }
    | { kind: "expired" }
    | { kind: "accepted" }
    | { kind: "email_mismatch" }
    | { kind: "already_member" }
    | { kind: "pharmacy_not_active" };

function toPublicInvitation(invitation: PharmacyInvitation): PublicInvitation {
    return {
        id: invitation.id,
        email: invitation.email,
        role: invitation.role,
        status: invitation.status,
        invitedByUserId: invitation.invitedByUserId,
        expiresAt: invitation.expiresAt,
        acceptedAt: invitation.acceptedAt,
        acceptedByUserId: invitation.acceptedByUserId,
        revokedAt: invitation.revokedAt,
        revokedByUserId: invitation.revokedByUserId,
        createdAt: invitation.createdAt,
        updatedAt: invitation.updatedAt,
    };
}

function invitationExpiresAt(now: Date): Date {
    return new Date(
        now.getTime() + env.INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000
    );
}

export async function createInvitationForPharmacy(
    args: CreateInvitationArgs
): Promise<CreatedInvitationResult> {
    const {
        pharmacyId,
        pharmacyName,
        actorUserId,
        actorName,
        actorRole,
        input,
        meta = {},
    } = args;

    if (!canManageRole(actorRole, input.role)) {
        throw new ForbiddenError(
            "Your role does not allow this action",
            "ROLE_FORBIDDEN"
        );
    }

    const email = input.email.trim().toLowerCase();
    const token = generateInvitationToken();
    const now = new Date();

    let invitation: PharmacyInvitation;

    try {
        invitation = await db.transaction(async (tx) => {
            await expireOverdueInvitationsInTx(tx, pharmacyId);

            const existingMembership = await findMembershipForEmailInTx(
                tx,
                pharmacyId,
                email
            );

            if (existingMembership) {
                throw new ConflictError(
                    "This user is already a member of the pharmacy",
                    "USER_ALREADY_MEMBER"
                );
            }

            const pendingInvitation = await findPendingInvitationByEmailInTx(
                tx,
                pharmacyId,
                email
            );

            if (pendingInvitation) {
                throw new ConflictError(
                    "An invitation is already pending for this email",
                    "INVITATION_ALREADY_PENDING"
                );
            }

            const pendingCount = await countPendingInvitationsInTx(
                tx,
                pharmacyId
            );

            if (pendingCount >= MAX_PENDING_INVITATIONS_PER_PHARMACY) {
                throw new ConflictError(
                    `A pharmacy can have at most ${MAX_PENDING_INVITATIONS_PER_PHARMACY} pending invitations`,
                    "TOO_MANY_PENDING_INVITATIONS"
                );
            }

            const created = await insertInvitationInTx(tx, {
                pharmacyId,
                email,
                role: input.role,
                tokenHash: hashInvitationToken(token),
                status: "PENDING",
                invitedByUserId: actorUserId,
                expiresAt: invitationExpiresAt(now),
            });

            if (!created) {
                throw new Error("Invitation insert returned no row");
            }

            await writeAuditLog(
                {
                    action: "pharmacy.invitation.created",
                    actorUserId,
                    pharmacyId,
                    entityType: "pharmacy_invitation",
                    entityId: created.id,
                    metadata: {
                        email: created.email,
                        role: created.role,
                    },
                },
                {
                    tx,
                    ipAddress: meta.ipAddress,
                    userAgent: meta.userAgent,
                }
            );

            return created;
        });
    } catch (error) {
        if (isUniqueViolation(error)) {
            const constraint = getUniqueViolationConstraint(error) ?? "";

            if (constraint.includes("pending_email")) {
                throw new ConflictError(
                    "An invitation is already pending for this email",
                    "INVITATION_ALREADY_PENDING"
                );
            }
        }

        throw error;
    }

    let emailSent = true;

    try {
        const content = invitationEmail({
            inviterName: actorName,
            pharmacyName,
            role: invitation.role,
            email: invitation.email,
            token,
        });

        await sendMail({ to: invitation.email, ...content });
    } catch (error) {
        emailSent = false;
        logger.error(
            { invitationId: invitation.id, pharmacyId, error },
            "pharmacy.invitation.email_failed"
        );
    }

    return {
        invitation: toPublicInvitation(invitation),
        emailSent,
    };
}

export async function listPendingInvitationsForPharmacy(
    pharmacyId: string
): Promise<PublicInvitation[]> {
    const invitations = await db.transaction(async (tx) => {
        await expireOverdueInvitationsInTx(tx, pharmacyId);
        return listPendingInvitationsInTx(tx, pharmacyId);
    });

    return invitations.map(toPublicInvitation);
}

export async function revokeInvitationForPharmacy(
    args: RevokeInvitationArgs
): Promise<PublicInvitation> {
    const {
        pharmacyId,
        invitationId,
        actorUserId,
        actorRole,
        meta = {},
    } = args;

    const outcome = await db.transaction(async (tx) => {
        const invitation = await findInvitationByIdForUpdateInTx(
            tx,
            invitationId,
            pharmacyId
        );

        if (!invitation) {
            throw new NotFoundError(
                "Invitation not found",
                "INVITATION_NOT_FOUND"
            );
        }

        if (!canManageRole(actorRole, invitation.role)) {
            throw new ForbiddenError(
                "Your role does not allow this action",
                "ROLE_FORBIDDEN"
            );
        }

        if (
            invitation.status === "PENDING" &&
            invitation.expiresAt.getTime() <= Date.now()
        ) {
            const expired = await updateInvitationInTx(tx, invitation.id, {
                status: "EXPIRED",
            });

            return {
                kind: "expired" as const,
                invitation: expired ?? invitation,
            };
        }

        if (invitation.status !== "PENDING") {
            throw new ConflictError(
                "Invitation is not pending",
                "INVITATION_NOT_PENDING"
            );
        }

        const revoked = await updateInvitationInTx(tx, invitation.id, {
            status: "REVOKED",
            revokedAt: new Date(),
            revokedByUserId: actorUserId,
        });

        if (!revoked) {
            throw new ConflictError(
                "Invitation is not pending",
                "INVITATION_NOT_PENDING"
            );
        }

        await writeAuditLog(
            {
                action: "pharmacy.invitation.revoked",
                actorUserId,
                pharmacyId,
                entityType: "pharmacy_invitation",
                entityId: revoked.id,
                metadata: {
                    email: revoked.email,
                    role: revoked.role,
                },
            },
            {
                tx,
                ipAddress: meta.ipAddress,
                userAgent: meta.userAgent,
            }
        );

        return { kind: "ok" as const, invitation: revoked };
    });

    if (outcome.kind === "expired") {
        throw new ConflictError("Invitation has expired", "INVITATION_EXPIRED");
    }

    return toPublicInvitation(outcome.invitation);
}

export interface RevokeInvitationsForInviterArgs {
    pharmacyId: string;
    inviterUserId: string;
    revokedByUserId: string | null;
    actorUserId: string | null;
    meta?: AuthRequestMeta;
}

/**
 * Revokes every pending invitation created by an inviter who just lost the
 * ability to invite (removed, suspended, left, or demoted below ADMIN).
 * Must run inside the same transaction as the membership mutation.
 */
export async function revokePendingInvitationsForInviterInTx(
    tx: Transaction,
    args: RevokeInvitationsForInviterArgs
): Promise<PharmacyInvitation[]> {
    const revoked = await revokePendingInvitationsByInviterInTx(
        tx,
        args.pharmacyId,
        args.inviterUserId,
        args.revokedByUserId
    );

    for (const invitation of revoked) {
        await writeAuditLog(
            {
                action: "pharmacy.invitation.revoked",
                actorUserId: args.actorUserId,
                pharmacyId: args.pharmacyId,
                entityType: "pharmacy_invitation",
                entityId: invitation.id,
                metadata: {
                    reason: "inviter_lost_access",
                    actorUserId: args.actorUserId,
                    inviterUserId: args.inviterUserId,
                    email: invitation.email,
                    role: invitation.role,
                },
            },
            {
                tx,
                ipAddress: args.meta?.ipAddress,
                userAgent: args.meta?.userAgent,
            }
        );
    }

    return revoked;
}

export async function acceptInvitationForUser(
    args: AcceptInvitationArgs
): Promise<AcceptedInvitationResult> {
    const { token, inviteeUserId, inviteeEmail, meta = {} } = args;
    const normalizedEmail = inviteeEmail.trim().toLowerCase();
    const tokenHash = hashInvitationToken(token);

    let outcome: AcceptOutcome;

    try {
        outcome = await db.transaction<AcceptOutcome>(async (tx) => {
            const invitation = await findInvitationByTokenHashForUpdateInTx(
                tx,
                tokenHash
            );

            if (!invitation) {
                return { kind: "not_found" };
            }

            if (invitation.status === "REVOKED") {
                return { kind: "revoked" };
            }

            if (invitation.status === "EXPIRED") {
                return { kind: "expired" };
            }

            if (invitation.status === "ACCEPTED") {
                return { kind: "accepted" };
            }

            const now = new Date();

            if (invitation.expiresAt.getTime() <= now.getTime()) {
                await updateInvitationInTx(tx, invitation.id, {
                    status: "EXPIRED",
                });
                return { kind: "expired" };
            }

            const pharmacy = await findPharmacyByIdInTx(
                tx,
                invitation.pharmacyId
            );

            if (!pharmacy) {
                return { kind: "not_found" };
            }

            if (pharmacy.status !== "ACTIVE") {
                return { kind: "pharmacy_not_active" };
            }

            if (invitation.email !== normalizedEmail) {
                return { kind: "email_mismatch" };
            }

            const existingMembership = await findMembershipForEmailInTx(
                tx,
                invitation.pharmacyId,
                normalizedEmail
            );

            if (existingMembership) {
                return { kind: "already_member" };
            }

            const membership = await insertMembershipInTx(tx, {
                userId: inviteeUserId,
                pharmacyId: invitation.pharmacyId,
                role: invitation.role,
                status: "ACTIVE",
            });

            if (!membership) {
                throw new Error("Membership insert returned no row");
            }

            const accepted = await updateInvitationInTx(tx, invitation.id, {
                status: "ACCEPTED",
                acceptedAt: now,
                acceptedByUserId: inviteeUserId,
            });

            if (!accepted) {
                throw new Error("Invitation update returned no row");
            }

            await writeAuditLog(
                {
                    action: "pharmacy.invitation.accepted",
                    actorUserId: inviteeUserId,
                    pharmacyId: invitation.pharmacyId,
                    entityType: "pharmacy_invitation",
                    entityId: invitation.id,
                    metadata: {
                        email: invitation.email,
                        role: invitation.role,
                    },
                },
                {
                    tx,
                    ipAddress: meta.ipAddress,
                    userAgent: meta.userAgent,
                }
            );

            return {
                kind: "ok",
                invitation: accepted,
                membership,
                pharmacy,
            };
        });
    } catch (error) {
        if (isUniqueViolation(error)) {
            throw new ConflictError(
                "This user is already a member of the pharmacy",
                "USER_ALREADY_MEMBER"
            );
        }

        throw error;
    }

    switch (outcome.kind) {
        case "not_found":
            throw new NotFoundError(
                "Invitation not found",
                "INVITATION_NOT_FOUND"
            );
        case "revoked":
            throw new ConflictError(
                "Invitation has been revoked",
                "INVITATION_REVOKED"
            );
        case "expired":
            throw new ConflictError(
                "Invitation has expired",
                "INVITATION_EXPIRED"
            );
        case "accepted":
            throw new ConflictError(
                "Invitation has already been accepted",
                "INVITATION_ALREADY_ACCEPTED"
            );
        case "email_mismatch":
            throw new ForbiddenError(
                "This invitation belongs to another email address",
                "INVITATION_EMAIL_MISMATCH"
            );
        case "already_member":
            throw new ConflictError(
                "This user is already a member of the pharmacy",
                "USER_ALREADY_MEMBER"
            );
        case "pharmacy_not_active":
            throw new ConflictError(
                "This pharmacy is not active",
                "PHARMACY_NOT_ACTIVE"
            );
    }

    return {
        invitation: toPublicInvitation(outcome.invitation),
        membership: outcome.membership,
        pharmacy: outcome.pharmacy,
    };
}
