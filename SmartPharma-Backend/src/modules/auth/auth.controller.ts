import type { Request, Response } from "express";
import { env } from "../../config/env";
import { NotFoundError, UnauthorizedError } from "../../errors/custom.error";
import { getAuthUser } from "../../lib/auth-context";
import {
    clearRefreshCookie,
    getRefreshTokenFromRequest,
    setRefreshCookie,
} from "../../lib/refresh-cookie";
import { hashRefreshToken } from "../../lib/refresh-token";
import { getValidatedBody, getValidatedParams } from "../../middlewares";
import { getUserMemberships, loginUser, registerUser } from "./auth.service";
import type {
    LoginInput,
    RegisterInput,
    SessionParams,
} from "./auth.validation";
import {
    listUserSessions,
    revokeAllSessionsForUser,
    revokeRefreshTokenByRawToken,
    revokeUserSession,
    rotateRefreshToken,
} from "./token/token.service";

export const register = async (_req: Request, res: Response) => {
    const input = getValidatedBody<RegisterInput>(res);
    const user = await registerUser(input);

    res.status(201).json({
        status: "success",
        data: { user },
    });
};

export const login = async (req: Request, res: Response) => {
    const input = getValidatedBody<LoginInput>(res);

    const result = await loginUser(input, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    setRefreshCookie(res, result.refreshToken);

    res.status(200).json({
        status: "success",
        data: {
            accessToken: result.accessToken,
            user: result.user,
            // Testing convenience only; production is cookie-only (D3).
            ...(env.NODE_ENV !== "production"
                ? { refreshToken: result.refreshToken }
                : {}),
        },
    });
};

export const refresh = async (req: Request, res: Response) => {
    const rawToken = getRefreshTokenFromRequest(req);

    if (!rawToken) {
        throw new UnauthorizedError(
            "Refresh token is required",
            "INVALID_REFRESH_TOKEN"
        );
    }

    const result = await rotateRefreshToken(rawToken, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    setRefreshCookie(res, result.refreshToken);

    res.status(200).json({
        status: "success",
        data: {
            accessToken: result.accessToken,
            user: result.user,
            ...(env.NODE_ENV !== "production"
                ? { refreshToken: result.refreshToken }
                : {}),
        },
    });
};

export const logout = async (req: Request, res: Response) => {
    const rawToken = getRefreshTokenFromRequest(req);

    if (rawToken) {
        await revokeRefreshTokenByRawToken(rawToken);
    }

    clearRefreshCookie(res);
    res.status(204).send();
};

export const logoutAll = async (req: Request, res: Response) => {
    const user = getAuthUser(req);

    await revokeAllSessionsForUser(user.id);

    clearRefreshCookie(res);
    res.status(204).send();
};

export const sessions = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const currentToken = getRefreshTokenFromRequest(req);
    const sessionsList = await listUserSessions(user.id, currentToken);

    res.status(200).json({
        status: "success",
        data: { sessions: sessionsList },
    });
};

export const deleteSession = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const { id } = getValidatedParams<SessionParams>(res);

    const revoked = await revokeUserSession(user.id, id);
    if (!revoked) {
        throw new NotFoundError("Session not found");
    }

    const currentToken = getRefreshTokenFromRequest(req);
    if (currentToken && hashRefreshToken(currentToken) === revoked.tokenHash) {
        clearRefreshCookie(res);
    }

    res.status(204).send();
};

export const me = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const memberships = await getUserMemberships(user.id);

    res.status(200).json({
        status: "success",
        data: { user, memberships },
    });
};
