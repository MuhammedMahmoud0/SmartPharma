import type { Request, Response } from "express";
import { getAuthUser } from "../../lib/auth-context";
import {
    getValidatedBody,
    getValidatedParams,
    getValidatedQuery,
} from "../../middlewares";
import {
    approvePharmacy as approvePharmacyReview,
    listAdminPharmacies as listPharmaciesForAdmin,
    rejectPharmacy as rejectPharmacyReview,
} from "./admin.service";
import type {
    ListAdminPharmaciesInput,
    PharmacyIdParams,
    RejectPharmacyInput,
} from "./admin.validation";

export const listAdminPharmacies = async (req: Request, res: Response) => {
    const query = getValidatedQuery<ListAdminPharmaciesInput>(res);
    const result = await listPharmaciesForAdmin(query);

    res.status(200).json({
        status: "success",
        data: result,
    });
};

export const approvePharmacy = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const { id } = getValidatedParams<PharmacyIdParams>(res);

    const pharmacy = await approvePharmacyReview(id, user.id, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    res.status(200).json({
        status: "success",
        data: { pharmacy },
    });
};

export const rejectPharmacy = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const { id } = getValidatedParams<PharmacyIdParams>(res);
    const { reason } = getValidatedBody<RejectPharmacyInput>(res);

    const pharmacy = await rejectPharmacyReview(id, user.id, reason, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    res.status(200).json({
        status: "success",
        data: { pharmacy },
    });
};
