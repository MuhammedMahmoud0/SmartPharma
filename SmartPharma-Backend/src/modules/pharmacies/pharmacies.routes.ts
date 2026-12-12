import { Router } from "express";
import { createPharmacyRateLimit } from "../../lib/rate-limit";
import {
    authenticate,
    requirePharmacyRole,
    requireVerifiedEmail,
    tenant,
    validate,
} from "../../middlewares";
import { pharmacyInvitationsRouter } from "../invitations";
import { membersRouter } from "../members";
import {
    createPharmacy,
    getCurrentPharmacy,
    listMyPharmacies,
    resubmitPharmacy,
    updateCurrentPharmacy,
} from "./pharmacies.controller";
import {
    createPharmacySchema,
    minePharmaciesSchema,
    resubmitPharmacySchema,
    updatePharmacySchema,
} from "./pharmacies.validation";

const router = Router();

router.post(
    "/",
    authenticate,
    requireVerifiedEmail,
    validate(createPharmacySchema),
    createPharmacyRateLimit,
    createPharmacy
);
router.post(
    "/:id/resubmit",
    authenticate,
    requireVerifiedEmail,
    validate(resubmitPharmacySchema),
    createPharmacyRateLimit,
    resubmitPharmacy
);
router.get(
    "/mine",
    authenticate,
    validate(minePharmaciesSchema),
    listMyPharmacies
);
router.use("/current/invitations", pharmacyInvitationsRouter);
router.use("/current/members", membersRouter);
router.get("/current", authenticate, tenant, getCurrentPharmacy);
router.patch(
    "/current",
    authenticate,
    tenant,
    requirePharmacyRole("ADMIN"),
    validate(updatePharmacySchema),
    updateCurrentPharmacy
);

export default router;
