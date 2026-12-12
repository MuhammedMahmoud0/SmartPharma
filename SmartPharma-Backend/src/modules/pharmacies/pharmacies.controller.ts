import type { Request, Response } from "express";
import { getAuthUser, getTenant } from "../../lib/auth-context";
import { getValidatedBody, getValidatedParams } from "../../middlewares";
import {
    createPharmacyForUser,
    listPharmaciesForUser,
    resubmitPharmacyForUser,
    updateCurrentPharmacy as updatePharmacyForCurrent,
} from "./pharmacies.service";
import type {
    CreatePharmacyInput,
    ResubmitPharmacyInput,
    UpdatePharmacyInput,
} from "./pharmacies.validation";

export const getCurrentPharmacy = (req: Request, res: Response) => {
    const { pharmacy, membership } = getTenant(req);

    res.status(200).json({
        status: "success",
        data: {
            pharmacy,
            membership,
        },
    });
};

export const createPharmacy = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const input = getValidatedBody<CreatePharmacyInput>(res);

    const result = await createPharmacyForUser(user.id, input, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    res.status(201).json({
        status: "success",
        data: result,
    });
};

export const listMyPharmacies = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const pharmacies = await listPharmaciesForUser(user.id);

    res.status(200).json({
        status: "success",
        data: { pharmacies },
    });
};

export const updateCurrentPharmacy = async (req: Request, res: Response) => {
    const tenant = getTenant(req);
    const input = getValidatedBody<UpdatePharmacyInput>(res);

    const pharmacy = await updatePharmacyForCurrent(tenant.pharmacy.id, input);

    res.status(200).json({
        status: "success",
        data: { pharmacy },
    });
};

export const resubmitPharmacy = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const { id } = getValidatedParams<{ id: string }>(res);
    const input = getValidatedBody<ResubmitPharmacyInput>(res);

    const pharmacy = await resubmitPharmacyForUser(user.id, id, input, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    res.status(200).json({
        status: "success",
        data: { pharmacy },
    });
};
