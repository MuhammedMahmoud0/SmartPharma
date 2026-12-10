import Redis from "ioredis";
import { env } from "./env";
import { logger } from "./logger";

let client: Redis | null = null;

export function getRedisClient(): Redis | null {
    if (!env.REDIS_URL) {
        return null;
    }

    if (!client) {
        client = new Redis(env.REDIS_URL, {
            maxRetriesPerRequest: 3,
        });

        client.on("error", (error) => {
            logger.error({ error }, "redis.error");
        });
    }

    return client;
}

export async function closeRedis(): Promise<void> {
    if (client) {
        await client.quit();
        client = null;
    }
}
