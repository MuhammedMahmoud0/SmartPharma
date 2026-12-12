import { Router } from "express";
import {
    invitationAcceptRateLimit,
    invitationCreatePharmacyRateLimit,
    invitationCreateUserRateLimit,
} from "../../lib/rate-limit";
import {
    authenticate,
    requirePharmacyRole,
    requireVerifiedEmail,
    tenant,
    validate,
} from "../../middlewares";
import {
    acceptInvitation,
    createInvitation,
    listInvitations,
    revokeInvitation,
} from "./invitations.controller";
import {
    acceptInvitationSchema,
    createInvitationSchema,
    listInvitationsSchema,
    revokeInvitationSchema,
} from "./invitations.validation";

export const pharmacyInvitationsRouter = Router();

pharmacyInvitationsRouter.post(
    "/",
    authenticate,
    tenant,
    requirePharmacyRole("ADMIN"),
    validate(createInvitationSchema),
    invitationCreateUserRateLimit,
    invitationCreatePharmacyRateLimit,
    createInvitation
);
pharmacyInvitationsRouter.get(
    "/",
    authenticate,
    tenant,
    requirePharmacyRole("ADMIN"),
    validate(listInvitationsSchema),
    listInvitations
);
pharmacyInvitationsRouter.delete(
    "/:id",
    authenticate,
    tenant,
    requirePharmacyRole("ADMIN"),
    validate(revokeInvitationSchema),
    revokeInvitation
);

export const invitationAcceptRouter = Router();

invitationAcceptRouter.post(
    "/accept",
    authenticate,
    requireVerifiedEmail,
    validate(acceptInvitationSchema),
    invitationAcceptRateLimit,
    acceptInvitation
);
