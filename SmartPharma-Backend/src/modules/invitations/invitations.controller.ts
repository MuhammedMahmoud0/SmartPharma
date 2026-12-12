import type { Request, Response } from "express";
import { getAuthUser, getTenant } from "../../lib/auth-context";
import { getValidatedBody, getValidatedParams } from "../../middlewares";
import {
    acceptInvitationForUser,
    createInvitationForPharmacy,
    listPendingInvitationsForPharmacy,
    revokeInvitationForPharmacy,
} from "./invitations.service";
import type {
    AcceptInvitationInput,
    CreateInvitationInput,
} from "./invitations.validation";

function requestMeta(req: Request) {
    return {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    };
}

export const createInvitation = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const tenant = getTenant(req);
    const input = getValidatedBody<CreateInvitationInput>(res);

    const result = await createInvitationForPharmacy({
        pharmacyId: tenant.pharmacy.id,
        pharmacyName: tenant.pharmacy.name,
        actorUserId: user.id,
        actorName:
            `${user.firstName} ${user.lastName}`.trim() ||
            "A pharmacy administrator",
        actorRole: tenant.membership.role,
        input,
        meta: requestMeta(req),
    });

    res.status(201).json({
        status: "success",
        data: result,
    });
};

export const listInvitations = async (req: Request, res: Response) => {
    const tenant = getTenant(req);

    const invitations = await listPendingInvitationsForPharmacy(
        tenant.pharmacy.id
    );

    res.status(200).json({
        status: "success",
        data: { invitations },
    });
};

export const revokeInvitation = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const tenant = getTenant(req);
    const { id } = getValidatedParams<{ id: string }>(res);

    const invitation = await revokeInvitationForPharmacy({
        pharmacyId: tenant.pharmacy.id,
        invitationId: id,
        actorUserId: user.id,
        actorRole: tenant.membership.role,
        meta: requestMeta(req),
    });

    res.status(200).json({
        status: "success",
        data: { invitation },
    });
};

export const acceptInvitation = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const input = getValidatedBody<AcceptInvitationInput>(res);

    const result = await acceptInvitationForUser({
        token: input.token,
        inviteeUserId: user.id,
        inviteeEmail: user.email,
        meta: requestMeta(req),
    });

    res.status(200).json({
        status: "success",
        data: result,
    });
};
