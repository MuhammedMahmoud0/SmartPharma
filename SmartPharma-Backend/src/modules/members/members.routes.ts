import { Router } from "express";
import {
    authenticate,
    requirePharmacyRole,
    tenant,
    validate,
} from "../../middlewares";
import {
    changeMemberRole,
    leavePharmacy,
    listMembers,
    reactivateMember,
    removeMember,
    suspendMember,
} from "./members.controller";
import {
    changeMemberRoleSchema,
    leavePharmacySchema,
    listMembersSchema,
    memberActionSchema,
} from "./members.validation";

export const membersRouter = Router();

membersRouter.get(
    "/",
    authenticate,
    tenant,
    requirePharmacyRole("ADMIN"),
    validate(listMembersSchema),
    listMembers
);

membersRouter.post(
    "/leave",
    authenticate,
    tenant,
    validate(leavePharmacySchema),
    leavePharmacy
);

membersRouter.patch(
    "/:id/role",
    authenticate,
    tenant,
    requirePharmacyRole("ADMIN"),
    validate(changeMemberRoleSchema),
    changeMemberRole
);

membersRouter.post(
    "/:id/suspend",
    authenticate,
    tenant,
    requirePharmacyRole("ADMIN"),
    validate(memberActionSchema),
    suspendMember
);

membersRouter.post(
    "/:id/reactivate",
    authenticate,
    tenant,
    requirePharmacyRole("ADMIN"),
    validate(memberActionSchema),
    reactivateMember
);

membersRouter.delete(
    "/:id",
    authenticate,
    tenant,
    requirePharmacyRole("ADMIN"),
    validate(memberActionSchema),
    removeMember
);
