import type { CookieOptions, Request, Response } from "express";
import { env } from "../config/env";

export const REFRESH_COOKIE_PATH = "/api/v1/auth";

export function refreshCookieOptions(): CookieOptions {
    return {
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: env.COOKIE_SAME_SITE,
        domain: env.COOKIE_DOMAIN,
        path: REFRESH_COOKIE_PATH,
        maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
    };
}

export function setRefreshCookie(res: Response, token: string): void {
    res.cookie(env.REFRESH_COOKIE_NAME, token, refreshCookieOptions());
}

export function clearRefreshCookie(res: Response): void {
    const { maxAge: _maxAge, ...options } = refreshCookieOptions();
    res.clearCookie(env.REFRESH_COOKIE_NAME, options);
}

/**
 * Cookie first. Outside production a body token is accepted so the `.http`
 * collections and tests can replay tokens without a cookie jar.
 */
export function getRefreshTokenFromRequest(req: Request): string | undefined {
    const cookieToken = req.cookies?.[env.REFRESH_COOKIE_NAME];
    if (typeof cookieToken === "string" && cookieToken.length > 0) {
        return cookieToken;
    }

    if (env.NODE_ENV !== "production") {
        const body = req.body as { refreshToken?: unknown } | undefined;
        const bodyToken = body?.refreshToken;
        if (typeof bodyToken === "string" && bodyToken.length > 0) {
            return bodyToken;
        }
    }

    return undefined;
}
