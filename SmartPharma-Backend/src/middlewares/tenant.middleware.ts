import type { RequestHandler } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "../db";
import { pharmacies, pharmacyMemberships } from "../db/schema";
import { BadRequestError, ForbiddenError } from "../errors/custom.error";
import { getAuthUser, getTenant } from "../lib/auth-context";
import type { PharmacyRole } from "../types/auth.types";

const pharmacyIdSchema = z.uuid();

const TENANT_HEADER = "x-pharmacy-id";

export const tenant: RequestHandler = async (req, _res, next) => {
    const user = getAuthUser(req);
    const rawPharmacyId = req.get(TENANT_HEADER);

    if (!rawPharmacyId) {
        throw new BadRequestError(
            "X-Pharmacy-Id header is required",
            [{ field: "headers.x-pharmacy-id", message: "Header is required" }],
            "TENANT_REQUIRED"
        );
    }

    const parsed = pharmacyIdSchema.safeParse(rawPharmacyId);
    if (!parsed.success) {
        throw new BadRequestError(
            "X-Pharmacy-Id header must be a valid UUID",
            [
                {
                    field: "headers.x-pharmacy-id",
                    message: "Must be a valid UUID",
                },
            ],
            "INVALID_TENANT_HEADER"
        );
    }

    const pharmacyId = parsed.data;

    const [membership] = await db
        .select({
            pharmacy: pharmacies,
            membership: pharmacyMemberships,
        })
        .from(pharmacyMemberships)
        .innerJoin(
            pharmacies,
            eq(pharmacies.id, pharmacyMemberships.pharmacyId)
        )
        .where(
            and(
                eq(pharmacyMemberships.userId, user.id),
                eq(pharmacyMemberships.pharmacyId, pharmacyId)
            )
        )
        .limit(1);

    if (!membership) {
        throw new ForbiddenError(
            "You do not have access to this pharmacy",
            "TENANT_ACCESS_DENIED"
        );
    }

    if (membership.membership.status !== "ACTIVE") {
        throw new ForbiddenError(
            "Your membership in this pharmacy is not active",
            "MEMBERSHIP_NOT_ACTIVE"
        );
    }

    if (membership.pharmacy.status !== "ACTIVE") {
        throw new ForbiddenError(
            "This pharmacy is not active",
            "PHARMACY_NOT_ACTIVE"
        );
    }

    req.tenant = {
        pharmacy: membership.pharmacy,
        membership: membership.membership,
    };

    next();
};

export const requirePharmacyRole = (
    ...roles: PharmacyRole[]
): RequestHandler => {
    return (req, _res, next) => {
        getAuthUser(req);
        const tenantContext = getTenant(req);
        const role = tenantContext.membership.role;

        // OWNER is the ultimate authority inside a pharmacy.
        if (role !== "OWNER" && !roles.includes(role)) {
            throw new ForbiddenError(
                "Your role does not allow this action",
                "ROLE_FORBIDDEN"
            );
        }

        next();
    };
};
