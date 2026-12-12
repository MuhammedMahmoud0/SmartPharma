import type { Request, Response } from "express";
import { getAuthUser, getTenant } from "../../lib/auth-context";
import { getValidatedBody, getValidatedParams } from "../../middlewares";
import {
    changeMemberRole as changeMemberRoleService,
    leavePharmacy as leavePharmacyService,
    listMembersForPharmacy,
    reactivateMember as reactivateMemberService,
    removeMember as removeMemberService,
    suspendMember as suspendMemberService,
} from "./members.service";
import type { ChangeMemberRoleInput } from "./members.validation";

function requestMeta(req: Request) {
    return {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    };
}

export const listMembers = async (req: Request, res: Response) => {
    const tenant = getTenant(req);
    const members = await listMembersForPharmacy(tenant.pharmacy.id);

    res.status(200).json({
        status: "success",
        data: { members },
    });
};

export const changeMemberRole = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const tenant = getTenant(req);
    const { id } = getValidatedParams<{ id: string }>(res);
    const input = getValidatedBody<ChangeMemberRoleInput>(res);

    const member = await changeMemberRoleService({
        pharmacyId: tenant.pharmacy.id,
        membershipId: id,
        actorUserId: user.id,
        input,
        meta: requestMeta(req),
    });

    res.status(200).json({
        status: "success",
        data: { member },
    });
};

export const suspendMember = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const tenant = getTenant(req);
    const { id } = getValidatedParams<{ id: string }>(res);

    const member = await suspendMemberService({
        pharmacyId: tenant.pharmacy.id,
        membershipId: id,
        actorUserId: user.id,
        meta: requestMeta(req),
    });

    res.status(200).json({
        status: "success",
        data: { member },
    });
};

export const reactivateMember = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const tenant = getTenant(req);
    const { id } = getValidatedParams<{ id: string }>(res);

    const member = await reactivateMemberService({
        pharmacyId: tenant.pharmacy.id,
        membershipId: id,
        actorUserId: user.id,
        meta: requestMeta(req),
    });

    res.status(200).json({
        status: "success",
        data: { member },
    });
};

export const removeMember = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const tenant = getTenant(req);
    const { id } = getValidatedParams<{ id: string }>(res);

    await removeMemberService({
        pharmacyId: tenant.pharmacy.id,
        membershipId: id,
        actorUserId: user.id,
        meta: requestMeta(req),
    });

    res.status(204).send();
};

export const leavePharmacy = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const tenant = getTenant(req);

    await leavePharmacyService({
        pharmacyId: tenant.pharmacy.id,
        actorUserId: user.id,
        meta: requestMeta(req),
    });

    res.status(204).send();
};
