import { afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../src/app";
import { env } from "../src/config/env";
import { pool } from "../src/db";

const ALLOWED_ORIGIN = "http://allowed.test";

function uniqueEmail(): string {
    return `rate-limit.${Date.now()}.${Math.random()
        .toString(36)
        .slice(2, 10)}@smartpharma.dev`;
}

describe("rate limiting", () => {
    it("returns 429 with Retry-After on the sixth login attempt", async () => {
        const email = uniqueEmail();
        env.RATE_LIMIT_ENABLED = true;

        try {
            for (let attempt = 0; attempt < 5; attempt += 1) {
                const res = await request(app)
                    .post("/api/v1/auth/login")
                    .send({ email, password: "WrongPass123!" });

                expect(res.status).toBe(401);
            }

            const blocked = await request(app)
                .post("/api/v1/auth/login")
                .send({ email, password: "WrongPass123!" });

            expect(blocked.status).toBe(429);
            expect(blocked.body.code).toBe("RATE_LIMITED");
            expect(blocked.headers["retry-after"]).toBeDefined();
            expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);

            const stillBlocked = await request(app)
                .post("/api/v1/auth/login")
                .send({ email, password: "WrongPass123!" });

            expect(stillBlocked.status).toBe(429);
        } finally {
            env.RATE_LIMIT_ENABLED = false;
        }
    });
});

describe("CORS and origin checks", () => {
    it("allows an allowlisted origin and exposes X-Pharmacy-Id", async () => {
        const res = await request(app)
            .options("/api/v1/auth/login")
            .set("Origin", ALLOWED_ORIGIN)
            .set("Access-Control-Request-Method", "POST")
            .set(
                "Access-Control-Request-Headers",
                "content-type,authorization,x-pharmacy-id"
            );

        expect(res.status).toBeLessThan(300);
        expect(res.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN);
        expect(res.headers["access-control-allow-credentials"]).toBe("true");
        expect(
            String(res.headers["access-control-allow-headers"]).toLowerCase()
        ).toContain("x-pharmacy-id");
    });

    it("does not send CORS headers to a non-allowlisted origin", async () => {
        const res = await request(app)
            .options("/api/v1/auth/login")
            .set("Origin", "http://evil.test")
            .set("Access-Control-Request-Method", "POST");

        expect(res.status).toBeLessThan(300);
        expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    });

    it("rejects cookie-auth requests from an untrusted origin", async () => {
        const denied = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Origin", "http://evil.test")
            .send({ refreshToken: "rt_not-a-real-token" });

        expect(denied.status).toBe(403);
        expect(denied.body.code).toBe("UNTRUSTED_ORIGIN");

        const allowed = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Origin", ALLOWED_ORIGIN)
            .send({ refreshToken: "rt_not-a-real-token" });

        expect(allowed.status).toBe(401);
        expect(allowed.body.code).toBe("INVALID_REFRESH_TOKEN");
    });
});

afterAll(async () => {
    await pool.end();
});
