import Redis from "ioredis";
import { env } from "./env";
import { logger } from "./logger";

let client: Redis | null = null;
let outageLogged = false;

export function getRedisClient(): Redis | null {
    if (!env.REDIS_URL) {
        return null;
    }

    if (!client) {
        const redis = new Redis(env.REDIS_URL, {
            enableOfflineQueue: false,
            maxRetriesPerRequest: 1,
            retryStrategy: (times) => Math.min(times * 200, 2_000),
        });
        client = redis;

        // ioredis emits an error on every retry while disconnected. Log only
        // the transition into an outage, not once per request or retry.
        redis.on("error", (error) => {
            if (client !== redis || outageLogged) {
                return;
            }

            outageLogged = true;
            logger.warn(
                { error },
                "Redis unavailable; rate limiting falls back to the per-process in-memory insurance limiter until Redis reconnects."
            );
        });

        redis.on("ready", () => {
            if (client !== redis) {
                return;
            }

            if (outageLogged) {
                logger.info(
                    "Redis reconnected; rate limiting is using Redis again."
                );
            }

            outageLogged = false;
        });
    }

    return client;
}

export async function closeRedis(): Promise<void> {
    if (!client) {
        return;
    }

    const redis = client;
    client = null;
    outageLogged = false;

    try {
        if (redis.status === "ready") {
            await redis.quit();
            return;
        }
    } catch {
        // Fall through to disconnect if a graceful quit fails.
    }

    redis.disconnect();
}
