import { afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import app from "../src/app";
import { db, pool } from "../src/db";
import { auditLogs, users } from "../src/db/schema";

const PASSWORD = "TestPass123!";
const createdUserIds: string[] = [];

async function registerUser() {
    const email = `phase2b.${Date.now()}.${Math.random()
        .toString(36)
        .slice(2, 10)}@smartpharma.dev`;

    const res = await request(app).post("/api/v1/auth/register").send({
        firstName: "Test",
        lastName: "Session",
        email,
        password: PASSWORD,
    });

    expect(res.status).toBe(201);

    const id = res.body.data.user.id as string;
    createdUserIds.push(id);

    return { email, id };
}

function refreshCookie(res: request.Response): string {
    const setCookie = res.headers["set-cookie"];
    const cookies = Array.isArray(setCookie)
        ? setCookie
        : setCookie
          ? [setCookie]
          : [];
    const cookie = cookies.find((value) => value.startsWith("sp_refresh="));

    if (!cookie) {
        throw new Error("refresh cookie missing");
    }

    return cookie.split(";")[0];
}

async function login(email: string) {
    const res = await request(app)
        .post("/api/v1/auth/login")
        .send({ email, password: PASSWORD });

    expect(res.status).toBe(200);

    return {
        res,
        accessToken: res.body.data.accessToken as string,
        cookie: refreshCookie(res),
    };
}

describe("refresh rotation", () => {
    it("rotates the token and revokes the whole family on reuse", async () => {
        const { email, id } = await registerUser();
        const first = await login(email);

        const rotated = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", first.cookie);

        expect(rotated.status).toBe(200);
        expect(rotated.body.data.accessToken).toEqual(expect.any(String));

        const secondCookie = refreshCookie(rotated);
        expect(secondCookie).not.toBe(first.cookie);

        const replay = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", first.cookie);

        expect(replay.status).toBe(401);
        expect(replay.body.code).toBe("REFRESH_TOKEN_REUSE");

        const afterReuse = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", secondCookie);

        expect(afterReuse.status).toBe(401);
        expect(afterReuse.body.code).toBe("INVALID_REFRESH_TOKEN");

        const audits = await db
            .select({ id: auditLogs.id })
            .from(auditLogs)
            .where(
                and(
                    eq(auditLogs.action, "auth.refresh.reuse_detected"),
                    eq(auditLogs.actorUserId, id)
                )
            );

        expect(audits.length).toBeGreaterThan(0);
    });

    it("rejects missing and unknown refresh tokens", async () => {
        const missing = await request(app).post("/api/v1/auth/refresh");
        expect(missing.status).toBe(401);
        expect(missing.body.code).toBe("INVALID_REFRESH_TOKEN");

        const unknown = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", "sp_refresh=rt_not-a-real-token");

        expect(unknown.status).toBe(401);
        expect(unknown.body.code).toBe("INVALID_REFRESH_TOKEN");
    });
});

describe("logout", () => {
    it("revokes the presented token and is idempotent", async () => {
        const { email } = await registerUser();
        const session = await login(email);

        const first = await request(app)
            .post("/api/v1/auth/logout")
            .set("Cookie", session.cookie);

        expect(first.status).toBe(204);

        const second = await request(app)
            .post("/api/v1/auth/logout")
            .set("Cookie", session.cookie);

        expect(second.status).toBe(204);

        const refresh = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", session.cookie);

        expect(refresh.status).toBe(401);
        expect(refresh.body.code).toBe("INVALID_REFRESH_TOKEN");
    });

    it("logout-all revokes every session for the user", async () => {
        const { email } = await registerUser();
        const first = await login(email);
        const second = await login(email);

        const res = await request(app)
            .post("/api/v1/auth/logout-all")
            .set("Authorization", `Bearer ${first.accessToken}`);

        expect(res.status).toBe(204);

        for (const cookie of [first.cookie, second.cookie]) {
            const refresh = await request(app)
                .post("/api/v1/auth/refresh")
                .set("Cookie", cookie);

            expect(refresh.status).toBe(401);
        }
    });
});

describe("sessions", () => {
    it("lists sessions, marks the current one, and revokes only own sessions", async () => {
        const { email } = await registerUser();
        const first = await login(email);
        const second = await login(email);

        const list = await request(app)
            .get("/api/v1/auth/sessions")
            .set("Authorization", `Bearer ${first.accessToken}`)
            .set("Cookie", first.cookie);

        expect(list.status).toBe(200);
        expect(list.body.data.sessions).toHaveLength(2);

        const current = list.body.data.sessions.find(
            (session: { isCurrent: boolean }) => session.isCurrent
        );
        const other = list.body.data.sessions.find(
            (session: { isCurrent: boolean }) => !session.isCurrent
        );

        expect(current).toBeTruthy();
        expect(other).toBeTruthy();

        const deleted = await request(app)
            .delete(`/api/v1/auth/sessions/${other.id}`)
            .set("Authorization", `Bearer ${first.accessToken}`);

        expect(deleted.status).toBe(204);

        const secondRefresh = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", second.cookie);

        expect(secondRefresh.status).toBe(401);

        const remaining = await request(app)
            .get("/api/v1/auth/sessions")
            .set("Authorization", `Bearer ${first.accessToken}`)
            .set("Cookie", first.cookie);

        expect(remaining.body.data.sessions).toHaveLength(1);
    });

    it("does not let a user delete another user's session", async () => {
        const first = await registerUser();
        const second = await registerUser();
        const firstSession = await login(first.email);
        const secondSession = await login(second.email);

        const secondList = await request(app)
            .get("/api/v1/auth/sessions")
            .set("Authorization", `Bearer ${secondSession.accessToken}`)
            .set("Cookie", secondSession.cookie);

        const secondSessionId = secondList.body.data.sessions[0].id as string;

        const res = await request(app)
            .delete(`/api/v1/auth/sessions/${secondSessionId}`)
            .set("Authorization", `Bearer ${firstSession.accessToken}`);

        expect(res.status).toBe(404);
        expect(res.body.code).toBe("NOT_FOUND");
    });

    it("requires authentication for session endpoints", async () => {
        const list = await request(app).get("/api/v1/auth/sessions");
        expect(list.status).toBe(401);

        const logoutAll = await request(app).post("/api/v1/auth/logout-all");
        expect(logoutAll.status).toBe(401);
    });
});

afterAll(async () => {
    if (createdUserIds.length > 0) {
        await db
            .delete(auditLogs)
            .where(inArray(auditLogs.actorUserId, createdUserIds));
        await db.delete(users).where(inArray(users.id, createdUserIds));
    }

    await pool.end();
});
