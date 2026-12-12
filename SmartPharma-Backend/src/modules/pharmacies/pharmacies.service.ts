import { db } from "../../db";
import type {
    NewPharmacy,
    Pharmacy,
    PharmacyMembership,
} from "../../db/schema";
import { ConflictError, NotFoundError } from "../../errors/custom.error";
import { writeAuditLog } from "../../lib/audit";
import {
    getUniqueViolationConstraint,
    isUniqueViolation,
} from "../../lib/db-errors";
import type { AuthRequestMeta } from "../auth/auth.types";
import {
    countPendingOwnerPharmaciesInTx,
    findActiveOwnerMembershipInTx,
    findPharmaciesForUser,
    findPharmacyByIdInTx,
    insertMembershipInTx,
    insertPharmacyInTx,
    lockUserForPharmacyCreationInTx,
    resubmitRejectedPharmacyInTx,
    updatePharmacy,
} from "./pharmacies.repository";
import { MAX_PENDING_PHARMACIES_PER_USER } from "./pharmacies.constants";
import { buildBaseSlug, slugForAttempt } from "./pharmacies.slug";
import type { UserPharmacy } from "./pharmacies.types";
import type {
    CreatePharmacyInput,
    ResubmitPharmacyInput,
    UpdatePharmacyInput,
} from "./pharmacies.validation";

const MAX_SLUG_ATTEMPTS = 5;

export interface CreatedPharmacy {
    pharmacy: Pharmacy;
    membership: PharmacyMembership;
}

export async function createPharmacyForUser(
    userId: string,
    input: CreatePharmacyInput,
    meta: AuthRequestMeta = {}
): Promise<CreatedPharmacy> {
    const baseSlug = buildBaseSlug(input.name);

    for (let attempt = 1; attempt <= MAX_SLUG_ATTEMPTS; attempt += 1) {
        const slug = slugForAttempt(baseSlug, attempt);

        try {
            return await db.transaction(async (tx) => {
                await lockUserForPharmacyCreationInTx(tx, userId);

                const pendingCount = await countPendingOwnerPharmaciesInTx(
                    tx,
                    userId
                );

                if (pendingCount >= MAX_PENDING_PHARMACIES_PER_USER) {
                    throw new ConflictError(
                        `You can have at most ${MAX_PENDING_PHARMACIES_PER_USER} pending pharmacies`,
                        "TOO_MANY_PENDING_PHARMACIES"
                    );
                }

                const pharmacy = await insertPharmacyInTx(tx, {
                    name: input.name,
                    slug,
                    description: input.description ?? null,
                    logoUrl: input.logoUrl ?? null,
                    phone: input.phone,
                    email: input.email ?? null,
                    address: input.address,
                    city: input.city,
                    licenseNumber: input.licenseNumber,
                    status: "PENDING",
                });

                if (!pharmacy) {
                    throw new Error("Pharmacy insert returned no row");
                }

                const membership = await insertMembershipInTx(tx, {
                    userId,
                    pharmacyId: pharmacy.id,
                    role: "OWNER",
                    status: "ACTIVE",
                });

                if (!membership) {
                    throw new Error("Membership insert returned no row");
                }

                await writeAuditLog(
                    {
                        action: "pharmacy.created",
                        actorUserId: userId,
                        pharmacyId: pharmacy.id,
                        entityType: "pharmacy",
                        entityId: pharmacy.id,
                        metadata: {
                            name: pharmacy.name,
                            licenseNumber: pharmacy.licenseNumber,
                        },
                    },
                    {
                        tx,
                        ipAddress: meta.ipAddress,
                        userAgent: meta.userAgent,
                    }
                );

                return { pharmacy, membership };
            });
        } catch (error) {
            if (!isUniqueViolation(error)) {
                throw error;
            }

            const constraint = getUniqueViolationConstraint(error) ?? "";

            if (constraint.includes("license_number")) {
                throw new ConflictError(
                    "A pharmacy with this license number already exists",
                    "LICENSE_NUMBER_ALREADY_EXISTS"
                );
            }

            if (constraint.includes("slug")) {
                continue;
            }

            throw error;
        }
    }

    throw new ConflictError(
        "Could not generate a unique pharmacy slug; please retry",
        "SLUG_CONFLICT"
    );
}

export async function listPharmaciesForUser(
    userId: string
): Promise<UserPharmacy[]> {
    const rows = await findPharmaciesForUser(userId);

    return rows.map((row) => ({
        pharmacy: row.pharmacy,
        membership: row.membership,
        rejectionReason:
            row.pharmacy.status === "REJECTED" ? row.pharmacy.reviewNote : null,
    }));
}

export async function updateCurrentPharmacy(
    pharmacyId: string,
    input: UpdatePharmacyInput
): Promise<Pharmacy> {
    const data: Partial<NewPharmacy> = {};

    if (input.name !== undefined) {
        data.name = input.name;
    }
    if (input.description !== undefined) {
        data.description = input.description;
    }
    if (input.logoUrl !== undefined) {
        data.logoUrl = input.logoUrl;
    }
    if (input.phone !== undefined) {
        data.phone = input.phone;
    }
    if (input.email !== undefined) {
        data.email = input.email;
    }
    if (input.address !== undefined) {
        data.address = input.address;
    }
    if (input.city !== undefined) {
        data.city = input.city;
    }

    const pharmacy = await updatePharmacy(pharmacyId, data);

    if (!pharmacy) {
        throw new NotFoundError("Pharmacy not found", "PHARMACY_NOT_FOUND");
    }

    return pharmacy;
}

export async function resubmitPharmacyForUser(
    userId: string,
    pharmacyId: string,
    input: ResubmitPharmacyInput,
    meta: AuthRequestMeta = {}
): Promise<Pharmacy> {
    try {
        return await db.transaction(async (tx) => {
            await lockUserForPharmacyCreationInTx(tx, userId);

            const membership = await findActiveOwnerMembershipInTx(
                tx,
                userId,
                pharmacyId
            );

            if (!membership) {
                throw new NotFoundError(
                    "Pharmacy not found",
                    "PHARMACY_NOT_FOUND"
                );
            }

            const pharmacy = await findPharmacyByIdInTx(tx, pharmacyId);

            if (!pharmacy) {
                throw new NotFoundError(
                    "Pharmacy not found",
                    "PHARMACY_NOT_FOUND"
                );
            }

            if (pharmacy.status !== "REJECTED") {
                throw new ConflictError(
                    "Pharmacy is not rejected",
                    "PHARMACY_NOT_REJECTED"
                );
            }

            const pendingCount = await countPendingOwnerPharmaciesInTx(
                tx,
                userId
            );

            if (pendingCount >= MAX_PENDING_PHARMACIES_PER_USER) {
                throw new ConflictError(
                    `You can have at most ${MAX_PENDING_PHARMACIES_PER_USER} pending pharmacies`,
                    "TOO_MANY_PENDING_PHARMACIES"
                );
            }

            const data: Partial<NewPharmacy> = {
                status: "PENDING",
                reviewNote: null,
                reviewedAt: null,
                reviewedByUserId: null,
            };
            const changedFields: string[] = [];

            if (input.name !== undefined) {
                data.name = input.name;
                if (input.name !== pharmacy.name) {
                    changedFields.push("name");
                }
            }
            if (input.description !== undefined) {
                data.description = input.description;
                if (input.description !== pharmacy.description) {
                    changedFields.push("description");
                }
            }
            if (input.logoUrl !== undefined) {
                data.logoUrl = input.logoUrl;
                if (input.logoUrl !== pharmacy.logoUrl) {
                    changedFields.push("logoUrl");
                }
            }
            if (input.phone !== undefined) {
                data.phone = input.phone;
                if (input.phone !== pharmacy.phone) {
                    changedFields.push("phone");
                }
            }
            if (input.email !== undefined) {
                data.email = input.email;
                if (input.email !== pharmacy.email) {
                    changedFields.push("email");
                }
            }
            if (input.address !== undefined) {
                data.address = input.address;
                if (input.address !== pharmacy.address) {
                    changedFields.push("address");
                }
            }
            if (input.city !== undefined) {
                data.city = input.city;
                if (input.city !== pharmacy.city) {
                    changedFields.push("city");
                }
            }
            if (input.licenseNumber !== undefined) {
                data.licenseNumber = input.licenseNumber;
                if (input.licenseNumber !== pharmacy.licenseNumber) {
                    changedFields.push("licenseNumber");
                }
            }

            const updated = await resubmitRejectedPharmacyInTx(
                tx,
                pharmacyId,
                data
            );

            if (!updated) {
                const current = await findPharmacyByIdInTx(tx, pharmacyId);

                if (!current) {
                    throw new NotFoundError(
                        "Pharmacy not found",
                        "PHARMACY_NOT_FOUND"
                    );
                }

                throw new ConflictError(
                    "Pharmacy is not rejected",
                    "PHARMACY_NOT_REJECTED"
                );
            }

            await writeAuditLog(
                {
                    action: "pharmacy.resubmitted",
                    actorUserId: userId,
                    pharmacyId: updated.id,
                    entityType: "pharmacy",
                    entityId: updated.id,
                    metadata: {
                        previousRejectionReason: pharmacy.reviewNote,
                        changedFields,
                    },
                },
                {
                    tx,
                    ipAddress: meta.ipAddress,
                    userAgent: meta.userAgent,
                }
            );

            return updated;
        });
    } catch (error) {
        if (isUniqueViolation(error)) {
            const constraint = getUniqueViolationConstraint(error) ?? "";

            if (constraint.includes("license_number")) {
                throw new ConflictError(
                    "A pharmacy with this license number already exists",
                    "LICENSE_NUMBER_ALREADY_EXISTS"
                );
            }
        }

        throw error;
    }
}
