import type { PharmacyRole } from "../../types/auth.types";

const ROLE_RANK: Record<PharmacyRole, number> = {
    OWNER: 4,
    ADMIN: 3,
    PHARMACIST: 2,
    INVENTORY_MANAGER: 1,
};

/**
 * OWNER may manage every role, including another OWNER, but last-owner
 * protection still applies to any mutation that would leave the pharmacy
 * without an active owner. ADMIN may only manage roles strictly below ADMIN.
 */
export function canManageMembership(
    actorRole: PharmacyRole,
    targetRole: PharmacyRole
): boolean {
    if (actorRole === "OWNER") {
        return true;
    }

    return ROLE_RANK[targetRole] < ROLE_RANK[actorRole];
}

/**
 * No one can assign OWNER in Phase 7. OWNER may assign any other role; ADMIN
 * may only assign roles strictly below ADMIN.
 */
export function canAssignRole(
    actorRole: PharmacyRole,
    newRole: PharmacyRole
): boolean {
    if (newRole === "OWNER") {
        return false;
    }

    if (actorRole === "OWNER") {
        return true;
    }

    return ROLE_RANK[newRole] < ROLE_RANK[actorRole];
}

export function canInvite(role: PharmacyRole): boolean {
    return role === "OWNER" || role === "ADMIN";
}
