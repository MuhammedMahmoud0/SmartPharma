import type { Pharmacy, PharmacyMembership } from "../../db/schema";

export interface UserPharmacy {
    pharmacy: Pharmacy;
    membership: PharmacyMembership;
    rejectionReason: string | null;
}
