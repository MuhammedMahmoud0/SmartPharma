import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env";
import { UnauthorizedError } from "../errors/custom.error";
import type { AccessTokenPayload } from "../types/auth.types";

const ALGORITHM = "HS256" as const;

export function signAccessToken(userId: string): string {
    return jwt.sign({ type: "access" }, env.ACCESS_TOKEN_SECRET, {
        algorithm: ALGORITHM,
        subject: userId,
        expiresIn: env.ACCESS_TOKEN_TTL as SignOptions["expiresIn"],
        issuer: env.JWT_ISSUER,
        audience: env.JWT_AUDIENCE,
    });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
    let decoded: string | jwt.JwtPayload;

    try {
        decoded = jwt.verify(token, env.ACCESS_TOKEN_SECRET, {
            algorithms: [ALGORITHM],
            issuer: env.JWT_ISSUER,
            audience: env.JWT_AUDIENCE,
        });
    } catch (error) {
        if (error instanceof jwt.TokenExpiredError) {
            throw new UnauthorizedError(
                "Access token has expired",
                "TOKEN_EXPIRED"
            );
        }
        throw new UnauthorizedError("Invalid access token", "INVALID_TOKEN");
    }

    if (
        typeof decoded === "string" ||
        typeof decoded.sub !== "string" ||
        decoded.type !== "access" ||
        typeof decoded.iat !== "number" ||
        typeof decoded.exp !== "number"
    ) {
        throw new UnauthorizedError("Invalid access token", "INVALID_TOKEN");
    }

    return {
        sub: decoded.sub,
        type: "access",
        iat: decoded.iat,
        exp: decoded.exp,
    };
}
