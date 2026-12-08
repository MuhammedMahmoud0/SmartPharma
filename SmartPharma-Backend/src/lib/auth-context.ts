import type { Request } from "express";
import { ForbiddenError, UnauthorizedError } from "../errors/custom.error";
import type { AuthenticatedUser, TenantContext } from "../types/auth.types";

export function getAuthUser(req: Request): AuthenticatedUser {
    if (!req.user) {
        throw new UnauthorizedError("Authentication required");
    }
    return req.user;
}

export function getTenant(req: Request): TenantContext {
    if (!req.tenant) {
        throw new ForbiddenError(
            "A pharmacy context is required for this request",
            "TENANT_REQUIRED"
        );
    }
    return req.tenant;
}
