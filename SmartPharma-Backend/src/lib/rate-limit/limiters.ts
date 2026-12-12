import type { Request } from "express";
import {
    RateLimiterMemory,
    RateLimiterRedis,
    type RateLimiterAbstract,
} from "rate-limiter-flexible";
import { env } from "../../config/env";
import { logger } from "../../config/logger";
import { getRedisClient } from "../../config/redis";

type RateLimiterOptions = ConstructorParameters<typeof RateLimiterMemory>[0];

let warnedAboutMemoryStore = false;

export function createRateLimiter(
    options: RateLimiterOptions
): RateLimiterAbstract {
    const redis = getRedisClient();

    if (redis) {
        return new RateLimiterRedis({
            storeClient: redis,
            ...options,
            insuranceLimiter: new RateLimiterMemory(options),
        });
    }

    if (!warnedAboutMemoryStore && env.NODE_ENV === "development") {
        logger.warn(
            "REDIS_URL is not set; rate limiting uses an in-memory store that resets on restart."
        );
        warnedAboutMemoryStore = true;
    }

    return new RateLimiterMemory(options);
}

export function ipKey(req: Request): string {
    return req.ip ?? "unknown";
}

export function userIdKey(req: Request): string {
    return req.user?.id ?? "unknown";
}

export function pharmacyIdKey(req: Request): string {
    return req.tenant?.pharmacy.id ?? "unknown";
}

export function emailIpKey(req: Request): string {
    const body = req.body as { email?: unknown } | undefined;
    const email =
        typeof body?.email === "string"
            ? body.email.trim().toLowerCase()
            : "unknown";

    return `${req.ip ?? "unknown"}:${email}`;
}
