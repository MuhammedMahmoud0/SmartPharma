import { Router } from "express";
import { authenticate, requireGlobalRole, validate } from "../../middlewares";
import {
    approvePharmacy,
    listAdminPharmacies,
    rejectPharmacy,
} from "./admin.controller";
import {
    approvePharmacySchema,
    listAdminPharmaciesSchema,
    rejectPharmacySchema,
} from "./admin.validation";

const router = Router();

// One role gate for the whole admin surface.
router.use(authenticate);
router.use(requireGlobalRole("SUPER_ADMIN"));

router.get(
    "/pharmacies",
    validate(listAdminPharmaciesSchema),
    listAdminPharmacies
);
router.post(
    "/pharmacies/:id/approve",
    validate(approvePharmacySchema),
    approvePharmacy
);
router.post(
    "/pharmacies/:id/reject",
    validate(rejectPharmacySchema),
    rejectPharmacy
);

export default router;
