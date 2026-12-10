import type { RequestHandler } from "express";
import { env } from "../config/env";
import { ForbiddenError } from "../errors/custom.error";

export const requireTrustedOrigin: RequestHandler = (req, _res, next) => {
    const origin = req.get("origin");

    if (!origin || env.CORS_ORIGINS.includes(origin)) {
        next();
        return;
    }

    next(new ForbiddenError("Origin is not allowed", "UNTRUSTED_ORIGIN"));
};
