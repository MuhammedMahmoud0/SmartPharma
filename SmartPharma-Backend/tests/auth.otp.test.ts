import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/mailer", () => ({
    sendMail: vi.fn(async () => undefined),
}));

import request from "supertest";
import { and, eq, inArray } from "drizzle-orm";
import app from "../src/app";
import { env } from "../src/config/env";
import { db, pool } from "../src/db";
import { auditLogs, otpCodes, users } from "../src/db/schema";
import { sendMail } from "../src/lib/mailer";

const PASSWORD = "TestPass123!";
const NEW_PASSWORD = "NewPass123!";
const createdUserIds: string[] = [];

function uniqueEmail(): string {
    return `phase3.${Date.now()}.${Math.random()
        .toString(36)
        .slice(2, 10)}@smartpharma.dev`;
}

async function registerUser() {
    const email = uniqueEmail();

    const res = await request(app).post("/api/v1/auth/register").send({
        firstName: "Test",
        lastName: "Otp",
        email,
        password: PASSWORD,
    });

    expect(res.status).toBe(201);

    const id = res.body.data.user.id as string;
    createdUserIds.push(id);

    return { email, id };
}

function lastOtpCode(): string {
    const calls = vi.mocked(sendMail).mock.calls;
    const last = calls[calls.length - 1];

    if (!last) {
        throw new Error("no email was sent");
    }

    const match = /<strong>(\d{6})<\/strong>/.exec(last[0].html);

    if (!match) {
        throw new Error("OTP code not found in the email body");
    }

    return match[1];
}

function wrongCode(code: string): string {
    return code === "000000" ? "111111" : "000000";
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

async function login(email: string, password: string = PASSWORD) {
    const res = await request(app)
        .post("/api/v1/auth/login")
        .send({ email, password });

    expect(res.status).toBe(200);

    return {
        res,
        accessToken: res.body.data.accessToken as string,
        cookie: refreshCookie(res),
    };
}

async function verifyUser(email: string): Promise<string> {
    const code = lastOtpCode();

    const res = await request(app)
        .post("/api/v1/auth/email/verify")
        .send({ email, code });

    expect(res.status).toBe(200);

    return code;
}

async function withVerificationFlag<T>(run: () => Promise<T>): Promise<T> {
    env.REQUIRE_EMAIL_VERIFICATION = true;

    try {
        return await run();
    } finally {
        env.REQUIRE_EMAIL_VERIFICATION = false;
    }
}

beforeEach(() => {
    vi.mocked(sendMail).mockClear();
});

describe("email verification", () => {
    it("verifies the email, audits it, and gates login while the flag is on", async () => {
        const { email, id } = await registerUser();

        expect(vi.mocked(sendMail)).toHaveBeenCalledTimes(1);

        const code = lastOtpCode();

        await withVerificationFlag(async () => {
            const blocked = await request(app)
                .post("/api/v1/auth/login")
                .send({ email, password: PASSWORD });

            expect(blocked.status).toBe(403);
            expect(blocked.body.code).toBe("EMAIL_NOT_VERIFIED");
        });

        const verified = await request(app)
            .post("/api/v1/auth/email/verify")
            .send({ email, code });

        expect(verified.status).toBe(200);
        expect(verified.body.data.user.isEmailVerified).toBe(true);

        const audits = await db
            .select({ id: auditLogs.id })
            .from(auditLogs)
            .where(
                and(
                    eq(auditLogs.action, "auth.email.verified"),
                    eq(auditLogs.actorUserId, id)
                )
            );

        expect(audits).toHaveLength(1);

        await withVerificationFlag(async () => {
            const allowed = await request(app)
                .post("/api/v1/auth/login")
                .send({ email, password: PASSWORD });

            expect(allowed.status).toBe(200);
        });

        const idempotent = await request(app)
            .post("/api/v1/auth/email/verify")
            .send({ email, code: wrongCode(code) });

        expect(idempotent.status).toBe(200);
        expect(idempotent.body.data.user.isEmailVerified).toBe(true);
    });

    it("counts failed attempts and blocks the code after five", async () => {
        const { email } = await registerUser();
        const code = lastOtpCode();
        const wrong = wrongCode(code);

        for (let attempt = 0; attempt < 5; attempt += 1) {
            const res = await request(app)
                .post("/api/v1/auth/email/verify")
                .send({ email, code: wrong });

            expect(res.status).toBe(400);
            expect(res.body.code).toBe("OTP_INVALID");
        }

        const exceeded = await request(app)
            .post("/api/v1/auth/email/verify")
            .send({ email, code: wrong });

        expect(exceeded.status).toBe(400);
        expect(exceeded.body.code).toBe("OTP_ATTEMPTS_EXCEEDED");

        const afterDelete = await request(app)
            .post("/api/v1/auth/email/verify")
            .send({ email, code });

        expect(afterDelete.status).toBe(400);
        expect(afterDelete.body.code).toBe("OTP_INVALID");
    });

    it("rejects an expired code and removes it", async () => {
        const { email, id } = await registerUser();
        const code = lastOtpCode();

        await db
            .update(otpCodes)
            .set({ expiresAt: new Date(Date.now() - 1000) })
            .where(
                and(
                    eq(otpCodes.userId, id),
                    eq(otpCodes.purpose, "EMAIL_VERIFICATION")
                )
            );

        const res = await request(app)
            .post("/api/v1/auth/email/verify")
            .send({ email, code });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe("OTP_EXPIRED");

        const rows = await db
            .select({ id: otpCodes.id })
            .from(otpCodes)
            .where(eq(otpCodes.userId, id));

        expect(rows).toHaveLength(0);
    });

    it("returns a generic error for an unknown email", async () => {
        const res = await request(app)
            .post("/api/v1/auth/email/verify")
            .send({ email: uniqueEmail(), code: "123456" });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe("OTP_INVALID");
    });
});

describe("email resend", () => {
    it("enforces the cooldown and stays generic for unknown or verified accounts", async () => {
        const { email } = await registerUser();

        const immediate = await request(app)
            .post("/api/v1/auth/email/resend")
            .send({ email });

        expect(immediate.status).toBe(429);
        expect(immediate.body.code).toBe("OTP_RESEND_COOLDOWN");
        expect(immediate.headers["retry-after"]).toBeDefined();

        const unknown = await request(app)
            .post("/api/v1/auth/email/resend")
            .send({ email: uniqueEmail() });

        expect(unknown.status).toBe(202);
        expect(vi.mocked(sendMail)).toHaveBeenCalledTimes(1);

        await verifyUser(email);
        vi.mocked(sendMail).mockClear();

        const verified = await request(app)
            .post("/api/v1/auth/email/resend")
            .send({ email });

        expect(verified.status).toBe(202);
        expect(vi.mocked(sendMail)).not.toHaveBeenCalled();
    });
});

describe("password reset", () => {
    it("resets the password, revokes all sessions, and clears the cookie", async () => {
        const { email, id } = await registerUser();
        await verifyUser(email);

        const session = await login(email);
        vi.mocked(sendMail).mockClear();

        const forgot = await request(app)
            .post("/api/v1/auth/password/forgot")
            .send({ email });

        expect(forgot.status).toBe(202);
        expect(vi.mocked(sendMail)).toHaveBeenCalledTimes(1);

        const resetCode = lastOtpCode();

        const reset = await request(app)
            .post("/api/v1/auth/password/reset")
            .send({ email, code: resetCode, password: NEW_PASSWORD });

        expect(reset.status).toBe(200);

        const setCookie = reset.headers["set-cookie"];
        const cookies = Array.isArray(setCookie)
            ? setCookie
            : setCookie
              ? [setCookie]
              : [];

        expect(cookies.some((value) => value.startsWith("sp_refresh=;"))).toBe(
            true
        );

        const oldPassword = await request(app)
            .post("/api/v1/auth/login")
            .send({ email, password: PASSWORD });

        expect(oldPassword.status).toBe(401);

        await login(email, NEW_PASSWORD);

        const oldRefresh = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", session.cookie);

        expect(oldRefresh.status).toBe(401);

        const audits = await db
            .select({ id: auditLogs.id })
            .from(auditLogs)
            .where(
                and(
                    eq(auditLogs.action, "auth.password.reset"),
                    eq(auditLogs.actorUserId, id)
                )
            );

        expect(audits).toHaveLength(1);

        const reuse = await request(app)
            .post("/api/v1/auth/password/reset")
            .send({ email, code: resetCode, password: "AnotherPass123!" });

        expect(reuse.status).toBe(400);
        expect(reuse.body.code).toBe("OTP_INVALID");
    });

    it("does not send a reset email for an unknown account", async () => {
        const res = await request(app)
            .post("/api/v1/auth/password/forgot")
            .send({ email: uniqueEmail() });

        expect(res.status).toBe(202);
        expect(vi.mocked(sendMail)).not.toHaveBeenCalled();
    });
});

describe("password change", () => {
    it("keeps the current session and revokes the other one", async () => {
        const { email, id } = await registerUser();
        await verifyUser(email);

        const first = await login(email);
        const second = await login(email);

        const wrongCurrent = await request(app)
            .post("/api/v1/auth/password/change")
            .set("Authorization", `Bearer ${first.accessToken}`)
            .set("Cookie", first.cookie)
            .send({
                currentPassword: "WrongPass123!",
                newPassword: NEW_PASSWORD,
            });

        expect(wrongCurrent.status).toBe(400);
        expect(wrongCurrent.body.code).toBe("INVALID_CURRENT_PASSWORD");

        const changed = await request(app)
            .post("/api/v1/auth/password/change")
            .set("Authorization", `Bearer ${first.accessToken}`)
            .set("Cookie", first.cookie)
            .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });

        expect(changed.status).toBe(204);

        const oldPassword = await request(app)
            .post("/api/v1/auth/login")
            .send({ email, password: PASSWORD });

        expect(oldPassword.status).toBe(401);

        await login(email, NEW_PASSWORD);

        const secondRefresh = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", second.cookie);

        expect(secondRefresh.status).toBe(401);

        const firstRefresh = await request(app)
            .post("/api/v1/auth/refresh")
            .set("Cookie", first.cookie);

        expect(firstRefresh.status).toBe(200);

        const audits = await db
            .select({ id: auditLogs.id })
            .from(auditLogs)
            .where(
                and(
                    eq(auditLogs.action, "auth.password.changed"),
                    eq(auditLogs.actorUserId, id)
                )
            );

        expect(audits).toHaveLength(1);
    });

    it("requires authentication and a valid payload", async () => {
        const unauthenticated = await request(app)
            .post("/api/v1/auth/password/change")
            .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });

        expect(unauthenticated.status).toBe(401);

        const badCode = await request(app)
            .post("/api/v1/auth/email/verify")
            .send({ email: uniqueEmail(), code: "abc" });

        expect(badCode.status).toBe(400);
        expect(badCode.body.code).toBe("VALIDATION_ERROR");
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
