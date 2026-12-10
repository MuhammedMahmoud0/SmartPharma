import type { Request, RequestHandler } from "express";
import {
    RateLimiterRes,
    type RateLimiterAbstract,
} from "rate-limiter-flexible";
import { env } from "../config/env";
import { TooManyRequestsError } from "../errors/custom.error";

export type RateLimitKey = (req: Request) => string;

export function rateLimit(
    limiter: RateLimiterAbstract,
    key: RateLimitKey
): RequestHandler {
    return async (req, _res, next) => {
        if (!env.RATE_LIMIT_ENABLED) {
            next();
            return;
        }

        try {
            await limiter.consume(key(req));
            next();
        } catch (error) {
            if (error instanceof RateLimiterRes) {
                const retryAfterSeconds = Math.max(
                    1,
                    Math.ceil(error.msBeforeNext / 1000)
                );

                next(
                    new TooManyRequestsError(
                        "Too many requests. Please try again later.",
                        retryAfterSeconds,
                        "RATE_LIMITED"
                    )
                );
                return;
            }

            // Redis outages are handled by the insurance limiter. Any error
            // reaching here is unexpected, so let the error middleware handle
            // it instead of allowing the request.
            next(error);
        }
    };
}
