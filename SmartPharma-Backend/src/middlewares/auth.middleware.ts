import type { RequestHandler } from "express";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { users } from "../db/schema";
import { ForbiddenError, UnauthorizedError } from "../errors/custom.error";
import { getAuthUser } from "../lib/auth-context";
import { verifyAccessToken } from "../lib/jwt";
import type { GlobalRole } from "../types/auth.types";

const BEARER_PREFIX = "Bearer ";

export const authenticate: RequestHandler = async (req, _res, next) => {
    const header = req.headers.authorization;

    if (!header?.startsWith(BEARER_PREFIX)) {
        throw new UnauthorizedError("Authentication required");
    }

    const token = header.slice(BEARER_PREFIX.length).trim();
    if (!token) {
        throw new UnauthorizedError("Authentication required");
    }

    const payload = verifyAccessToken(token);

    const [user] = await db
        .select({
            id: users.id,
            firstName: users.firstName,
            lastName: users.lastName,
            email: users.email,
            phone: users.phone,
            globalRole: users.globalRole,
            isEmailVerified: users.isEmailVerified,
            isActive: users.isActive,
            createdAt: users.createdAt,
            updatedAt: users.updatedAt,
        })
        .from(users)
        .where(eq(users.id, payload.sub))
        .limit(1);

    if (!user || !user.isActive) {
        throw new UnauthorizedError(
            "This account is not available",
            "ACCOUNT_UNAVAILABLE"
        );
    }

    req.user = user;
    next();
};

export const requireGlobalRole = (...roles: GlobalRole[]): RequestHandler => {
    return (req, _res, next) => {
        const user = getAuthUser(req);

        if (!roles.includes(user.globalRole)) {
            throw new ForbiddenError(
                "You do not have permission to perform this action"
            );
        }

        next();
    };
};

export const requireVerifiedEmail: RequestHandler = (req, _res, next) => {
    const user = getAuthUser(req);

    if (!user.isEmailVerified) {
        throw new ForbiddenError(
            "Please verify your email before continuing",
            "EMAIL_NOT_VERIFIED"
        );
    }

    next();
};
