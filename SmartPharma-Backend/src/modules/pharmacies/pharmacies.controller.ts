import type { Request, Response } from "express";
import { getTenant } from "../../lib/auth-context";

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
