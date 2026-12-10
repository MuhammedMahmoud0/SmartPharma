import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { inArray } from "drizzle-orm";

const FAILING_REDIS_URL = "redis://127.0.0.1:6399";
const PASSWORD = "TestPass123!";

// These must be set before importing the application: env.ts is parsed at
// module load and the rate-limit limiters are created when routes are loaded.
process.env.REDIS_URL = FAILING_REDIS_URL;
process.env.RATE_LIMIT_ENABLED = "true";

let app: Express;
let env: (typeof import("../src/config/env"))["env"];
let db: (typeof import("../src/db"))["db"];
let pool: (typeof import("../src/db"))["pool"];
let users: (typeof import("../src/db/schema"))["users"];
let closeRedis: (typeof import("../src/config/redis"))["closeRedis"];

const createdUserIds: string[] = [];

function uniqueEmail(prefix: string): string {
    return `${prefix}.${Date.now()}.${Math.random()
        .toString(36)
        .slice(2, 10)}@smartpharma.dev`;
}

beforeAll(async () => {
    app = (await import("../src/app")).default;
    ({ env } = await import("../src/config/env"));
    ({ db, pool } = await import("../src/db"));
    ({ users } = await import("../src/db/schema"));
    ({ closeRedis } = await import("../src/config/redis"));
});

describe("rate limiting with Redis unavailable", () => {
    it("uses the in-memory insurance limiter for login and blocking", async () => {
        expect(env.REDIS_URL).toBe(FAILING_REDIS_URL);
        expect(env.RATE_LIMIT_ENABLED).toBe(true);

        const { getRedisClient } = await import("../src/config/redis");
        const redis = getRedisClient();

        expect(redis).not.toBeNull();
        expect(redis?.status).not.toBe("ready");

        const email = uniqueEmail("insurance");
        const register = await request(app)
            .post("/api/v1/auth/register")
            .send({
                firstName: "Insurance",
                lastName: "Limiter",
                email,
                password: PASSWORD,
            });

        expect(register.status).toBe(201);

        const userId = register.body.data.user.id as string;
        createdUserIds.push(userId);

        const login = await request(app)
            .post("/api/v1/auth/login")
            .send({ email, password: PASSWORD });

        expect(login.status).toBe(200);

        const wrongEmail = uniqueEmail("insurance-block");

        for (let attempt = 0; attempt < 5; attempt += 1) {
            const res = await request(app)
                .post("/api/v1/auth/login")
                .send({ email: wrongEmail, password: "WrongPass123!" });

            expect(res.status).toBe(401);
        }

        const blocked = await request(app)
            .post("/api/v1/auth/login")
            .send({ email: wrongEmail, password: "WrongPass123!" });

        expect(blocked.status).toBe(429);
        expect(blocked.body.code).toBe("RATE_LIMITED");
        expect(blocked.headers["retry-after"]).toBeDefined();
        expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    });
});

afterAll(async () => {
    if (createdUserIds.length > 0) {
        await db.delete(users).where(inArray(users.id, createdUserIds));
    }

    await closeRedis();
    await pool.end();
});
