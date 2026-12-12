import type { PharmacyRole } from "../../types/auth.types";

export const MAX_PENDING_INVITATIONS_PER_PHARMACY = 20;

const ROLE_RANK: Record<PharmacyRole, number> = {
    OWNER: 4,
    ADMIN: 3,
    PHARMACIST: 2,
    INVENTORY_MANAGER: 1,
};

/**
 * OWNER can manage every non-OWNER role. Every other actor can only manage
 * roles strictly below their own, so an ADMIN cannot invite or revoke another
 * ADMIN.
 */
export function canManageRole(
    actorRole: PharmacyRole,
    targetRole: PharmacyRole
): boolean {
    if (actorRole === "OWNER") {
        return targetRole !== "OWNER";
    }

    return ROLE_RANK[targetRole] < ROLE_RANK[actorRole];
}
