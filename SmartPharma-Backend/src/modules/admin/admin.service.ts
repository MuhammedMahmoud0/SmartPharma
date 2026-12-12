import { db } from "../../db";
import type { NewPharmacy, Pharmacy } from "../../db/schema";
import { ConflictError, NotFoundError } from "../../errors/custom.error";
import { writeAuditLog } from "../../lib/audit";
import type { AuthRequestMeta } from "../auth/auth.types";
import {
    findPharmacyStatusInTx,
    listAdminPharmaciesPage,
    updatePendingPharmacyInTx,
} from "./admin.repository";
import type { ListAdminPharmaciesInput } from "./admin.validation";

export interface AdminPharmacyList {
    pharmacies: Pharmacy[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
}

export async function listAdminPharmacies(
    input: ListAdminPharmaciesInput
): Promise<AdminPharmacyList> {
    const { pharmacies, total } = await listAdminPharmaciesPage(input);

    return {
        pharmacies,
        pagination: {
            page: input.page,
            limit: input.limit,
            total,
            totalPages: Math.ceil(total / input.limit),
        },
    };
}

async function reviewPharmacy(
    pharmacyId: string,
    actorUserId: string,
    data: Partial<NewPharmacy>,
    action: "pharmacy.approved" | "pharmacy.rejected",
    metadata: Record<string, unknown>,
    meta: AuthRequestMeta
): Promise<Pharmacy> {
    return db.transaction(async (tx) => {
        const updated = await updatePendingPharmacyInTx(tx, pharmacyId, data);

        if (!updated) {
            const existing = await findPharmacyStatusInTx(tx, pharmacyId);

            if (!existing) {
                throw new NotFoundError(
                    "Pharmacy not found",
                    "PHARMACY_NOT_FOUND"
                );
            }

            throw new ConflictError(
                "Pharmacy has already been reviewed",
                "PHARMACY_ALREADY_REVIEWED"
            );
        }

        await writeAuditLog(
            {
                action,
                actorUserId,
                pharmacyId: updated.id,
                entityType: "pharmacy",
                entityId: updated.id,
                metadata,
            },
            {
                tx,
                ipAddress: meta.ipAddress,
                userAgent: meta.userAgent,
            }
        );

        return updated;
    });
}

export async function approvePharmacy(
    pharmacyId: string,
    actorUserId: string,
    meta: AuthRequestMeta = {}
): Promise<Pharmacy> {
    return reviewPharmacy(
        pharmacyId,
        actorUserId,
        {
            status: "ACTIVE",
            reviewNote: null,
            reviewedAt: new Date(),
            reviewedByUserId: actorUserId,
        },
        "pharmacy.approved",
        { status: "ACTIVE" },
        meta
    );
}

export async function rejectPharmacy(
    pharmacyId: string,
    actorUserId: string,
    reason: string,
    meta: AuthRequestMeta = {}
): Promise<Pharmacy> {
    return reviewPharmacy(
        pharmacyId,
        actorUserId,
        {
            status: "REJECTED",
            reviewNote: reason,
            reviewedAt: new Date(),
            reviewedByUserId: actorUserId,
        },
        "pharmacy.rejected",
        { reason },
        meta
    );
}
