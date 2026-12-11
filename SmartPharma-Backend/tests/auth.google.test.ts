import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/google", () => ({
    verifyGoogleIdToken: vi.fn(),
}));

vi.mock("../src/lib/mailer", () => ({
    sendMail: vi.fn(async () => undefined),
}));

import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import app from "../src/app";
import { db, pool } from "../src/db";
import { auditLogs, oauthAccounts, users } from "../src/db/schema";
import { verifyGoogleIdToken, type GoogleProfile } from "../src/lib/google";
import { sendMail } from "../src/lib/mailer";
import { UnauthorizedError } from "../src/errors/custom.error";

const PASSWORD = "TestPass123!";
const NEW_PASSWORD = "ResetPass456!";
const createdUserIds = new Set<string>();

function uniqueEmail(prefix = "google"): string {
    return `${prefix}.${Date.now()}.${Math.random()
        .toString(36)
        .slice(2, 10)}@smartpharma.dev`;
}

function uniqueSub(): string {
    return `google-sub-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}`;
}

function makeProfile(overrides: Partial<GoogleProfile> = {}): GoogleProfile {
    return {
        providerAccountId: uniqueSub(),
        email: uniqueEmail(),
        firstName: "Google",
        lastName: "User",
        emailVerified: true,
        ...overrides,
    };
}

function trackUser(res: request.Response): string {
    const id = res.body.data.user.id as string;
    createdUserIds.add(id);
    return id;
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

async function registerLocalUser(verified: boolean) {
    const email = uniqueEmail("local");
    const res = await request(app).post("/api/v1/auth/register").send({
        firstName: "Local",
        lastName: "User",
        email,
        password: PASSWORD,
    });

    expect(res.status).toBe(201);

    const id = trackUser(res);

    if (verified) {
        await db
            .update(users)
            .set({ isEmailVerified: true })
            .where(eq(users.id, id));
    }

    return { email, id };
}

async function loginLocal(email: string, password = PASSWORD) {
    const res = await request(app)
        .post("/api/v1/auth/login")
        .send({ email, password });

    return res;
}

async function loginLocalOk(email: string, password = PASSWORD) {
    const res = await loginLocal(email, password);
    expect(res.status).toBe(200);

    return {
        accessToken: res.body.data.accessToken as string,
        cookie: refreshCookie(res),
    };
}

function signInWithGoogle() {
    return request(app)
        .post("/api/v1/auth/google")
        .send({ idToken: "google-id-token" });
}

beforeEach(() => {
    vi.mocked(verifyGoogleIdToken).mockReset();
    vi.mocked(sendMail).mockClear();
});

describe("POST /auth/google", () => {
    it("creates a verified Google-only user and normalizes a mixed-case email", async () => {
        const email = `Mixed.Case.${Date.now()}.${Math.random()
            .toString(36)
            .slice(2, 10)}@SmartPharma.DEV`;
        const profile = makeProfile({ email });

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const res = await signInWithGoogle();

        expect(res.status).toBe(200);
        expect(res.body.data.user.email).toBe(email.toLowerCase());
        expect(res.body.data.user.isEmailVerified).toBe(true);
        expect(res.body.data.user.passwordHash).toBeUndefined();
        expect(refreshCookie(res)).toContain("sp_refresh=");

        const id = trackUser(res);
        const [user] = await db.select().from(users).where(eq(users.id, id));
        const accounts = await db
            .select()
            .from(oauthAccounts)
            .where(eq(oauthAccounts.userId, id));

        expect(user.passwordHash).toBeNull();
        expect(user.isEmailVerified).toBe(true);
        expect(accounts).toHaveLength(1);
        expect(accounts[0].provider).toBe("GOOGLE");
        expect(accounts[0].providerAccountId).toBe(profile.providerAccountId);
    });

    it("falls back to non-null names when Google omits them", async () => {
        const profile = makeProfile({ firstName: "", lastName: "" });

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const res = await signInWithGoogle();

        expect(res.status).toBe(200);

        const id = trackUser(res);
        const [user] = await db.select().from(users).where(eq(users.id, id));

        expect(user.firstName.length).toBeGreaterThan(0);
        expect(user.lastName.length).toBeGreaterThan(0);
    });

    it("logs in an existing linked user without creating another user", async () => {
        const profile = makeProfile();
        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const first = await signInWithGoogle();
        expect(first.status).toBe(200);
        const id = trackUser(first);

        const second = await signInWithGoogle();
        expect(second.status).toBe(200);

        const sameUser = trackUser(second);
        const rows = await db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, profile.email.toLowerCase()));

        expect(sameUser).toBe(id);
        expect(rows).toHaveLength(1);
    });

    it("auto-links a verified local user with the same email", async () => {
        const local = await registerLocalUser(true);
        const profile = makeProfile({ email: local.email });

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const res = await signInWithGoogle();

        expect(res.status).toBe(200);
        expect(res.body.data.user.id).toBe(local.id);

        const accounts = await db
            .select()
            .from(oauthAccounts)
            .where(eq(oauthAccounts.userId, local.id));

        expect(accounts).toHaveLength(1);
        expect(accounts[0].providerAccountId).toBe(profile.providerAccountId);
    });

    it("refuses to auto-link an unverified local user", async () => {
        const local = await registerLocalUser(false);
        const profile = makeProfile({ email: local.email });

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const res = await signInWithGoogle();

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("GOOGLE_ACCOUNT_CONFLICT");

        const accounts = await db
            .select()
            .from(oauthAccounts)
            .where(eq(oauthAccounts.userId, local.id));

        expect(accounts).toHaveLength(0);
    });

    it("rejects an unverified Google email", async () => {
        const profile = makeProfile({ emailVerified: false });
        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const res = await signInWithGoogle();

        expect(res.status).toBe(401);
        expect(res.body.code).toBe("GOOGLE_EMAIL_NOT_VERIFIED");

        const rows = await db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, profile.email.toLowerCase()));

        expect(rows).toHaveLength(0);
    });

    it("returns 401 for an invalid Google token", async () => {
        vi.mocked(verifyGoogleIdToken).mockRejectedValue(
            new UnauthorizedError(
                "Invalid Google token",
                "GOOGLE_TOKEN_INVALID"
            )
        );

        const res = await signInWithGoogle();

        expect(res.status).toBe(401);
        expect(res.body.code).toBe("GOOGLE_TOKEN_INVALID");
    });

    it("rejects an inactive linked user", async () => {
        const profile = makeProfile();
        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const first = await signInWithGoogle();
        expect(first.status).toBe(200);
        const id = trackUser(first);

        await db.update(users).set({ isActive: false }).where(eq(users.id, id));

        const second = await signInWithGoogle();

        expect(second.status).toBe(401);
        expect(second.body.code).toBe("ACCOUNT_UNAVAILABLE");
    });

    it("rejects auto-link to an inactive local user", async () => {
        const local = await registerLocalUser(true);
        const profile = makeProfile({ email: local.email });

        await db
            .update(users)
            .set({ isActive: false })
            .where(eq(users.id, local.id));

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const res = await signInWithGoogle();

        expect(res.status).toBe(401);
        expect(res.body.code).toBe("ACCOUNT_UNAVAILABLE");

        const accounts = await db
            .select()
            .from(oauthAccounts)
            .where(eq(oauthAccounts.userId, local.id));

        expect(accounts).toHaveLength(0);
    });

    it("rejects an untrusted Origin", async () => {
        const res = await request(app)
            .post("/api/v1/auth/google")
            .set("Origin", "http://evil.com")
            .send({ idToken: "google-id-token" });

        expect(res.status).toBe(403);
        expect(res.body.code).toBe("UNTRUSTED_ORIGIN");
        expect(vi.mocked(verifyGoogleIdToken)).not.toHaveBeenCalled();
    });

    it("handles concurrent sign-ins for the same new Google subject", async () => {
        const profile = makeProfile();
        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const [first, second] = await Promise.all([
            signInWithGoogle(),
            signInWithGoogle(),
        ]);

        expect(first.status).toBe(200);
        expect(second.status).toBe(200);

        const firstId = trackUser(first);
        const secondId = trackUser(second);
        expect(firstId).toBe(secondId);

        const userRows = await db
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, profile.email.toLowerCase()));
        const accountRows = await db
            .select({ id: oauthAccounts.id })
            .from(oauthAccounts)
            .where(
                eq(oauthAccounts.providerAccountId, profile.providerAccountId)
            );

        expect(userRows).toHaveLength(1);
        expect(accountRows).toHaveLength(1);
    });
});

describe("POST /auth/google/link", () => {
    it("links a verified Google identity to a verified local user", async () => {
        const local = await registerLocalUser(true);
        const session = await loginLocalOk(local.email);
        const profile = makeProfile({ email: local.email });

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const res = await request(app)
            .post("/api/v1/auth/google/link")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ idToken: "google-id-token" });

        expect(res.status).toBe(200);
        expect(res.body.data.user.id).toBe(local.id);

        const accounts = await db
            .select()
            .from(oauthAccounts)
            .where(eq(oauthAccounts.userId, local.id));

        expect(accounts).toHaveLength(1);
    });

    it("is idempotent when the same Google subject is already linked", async () => {
        const local = await registerLocalUser(true);
        const session = await loginLocalOk(local.email);
        const profile = makeProfile({ email: local.email });

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        await request(app)
            .post("/api/v1/auth/google/link")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ idToken: "google-id-token" });

        const second = await request(app)
            .post("/api/v1/auth/google/link")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ idToken: "google-id-token" });

        expect(second.status).toBe(200);

        const accounts = await db
            .select()
            .from(oauthAccounts)
            .where(eq(oauthAccounts.userId, local.id));

        expect(accounts).toHaveLength(1);
    });

    it("rejects a different Google identity when one is already linked", async () => {
        const local = await registerLocalUser(true);
        const session = await loginLocalOk(local.email);
        const firstProfile = makeProfile({ email: local.email });

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(firstProfile);

        await request(app)
            .post("/api/v1/auth/google/link")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ idToken: "google-id-token" });

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(
            makeProfile({ email: local.email })
        );

        const res = await request(app)
            .post("/api/v1/auth/google/link")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ idToken: "google-id-token" });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("GOOGLE_ALREADY_LINKED");
    });

    it("rejects a Google email that does not match the local user", async () => {
        const local = await registerLocalUser(true);
        const session = await loginLocalOk(local.email);

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(makeProfile());

        const res = await request(app)
            .post("/api/v1/auth/google/link")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ idToken: "google-id-token" });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("GOOGLE_EMAIL_MISMATCH");
    });

    it("requires a verified Google email", async () => {
        const local = await registerLocalUser(true);
        const session = await loginLocalOk(local.email);

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(
            makeProfile({ email: local.email, emailVerified: false })
        );

        const res = await request(app)
            .post("/api/v1/auth/google/link")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ idToken: "google-id-token" });

        expect(res.status).toBe(401);
        expect(res.body.code).toBe("GOOGLE_EMAIL_NOT_VERIFIED");
    });

    it("rejects a Google subject owned by another user", async () => {
        const profile = makeProfile();
        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const googleUser = await signInWithGoogle();
        expect(googleUser.status).toBe(200);
        trackUser(googleUser);

        const local = await registerLocalUser(true);
        const session = await loginLocalOk(local.email);

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(
            makeProfile({
                providerAccountId: profile.providerAccountId,
                email: local.email,
            })
        );

        const res = await request(app)
            .post("/api/v1/auth/google/link")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ idToken: "google-id-token" });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("GOOGLE_ACCOUNT_CONFLICT");
    });
});

describe("DELETE /auth/google", () => {
    it("unlinks Google when the user still has a password", async () => {
        const local = await registerLocalUser(true);
        const session = await loginLocalOk(local.email);
        const profile = makeProfile({ email: local.email });

        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        await request(app)
            .post("/api/v1/auth/google/link")
            .set("Authorization", `Bearer ${session.accessToken}`)
            .send({ idToken: "google-id-token" });

        const res = await request(app)
            .delete("/api/v1/auth/google")
            .set("Authorization", `Bearer ${session.accessToken}`);

        expect(res.status).toBe(204);

        const accounts = await db
            .select()
            .from(oauthAccounts)
            .where(eq(oauthAccounts.userId, local.id));

        expect(accounts).toHaveLength(0);
    });

    it("returns 404 when Google is not linked", async () => {
        const local = await registerLocalUser(true);
        const session = await loginLocalOk(local.email);

        const res = await request(app)
            .delete("/api/v1/auth/google")
            .set("Authorization", `Bearer ${session.accessToken}`);

        expect(res.status).toBe(404);
        expect(res.body.code).toBe("GOOGLE_NOT_LINKED");
    });

    it("refuses to unlink a Google-only user", async () => {
        const profile = makeProfile();
        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const signIn = await signInWithGoogle();
        expect(signIn.status).toBe(200);
        trackUser(signIn);

        const res = await request(app)
            .delete("/api/v1/auth/google")
            .set("Authorization", `Bearer ${signIn.body.data.accessToken}`);

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("GOOGLE_ONLY_CREDENTIAL");
    });
});

describe("Google-only password access", () => {
    it("returns INVALID_CREDENTIALS for password login before a password exists", async () => {
        const profile = makeProfile();
        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const signIn = await signInWithGoogle();
        expect(signIn.status).toBe(200);
        trackUser(signIn);

        const res = await loginLocal(profile.email.toLowerCase());

        expect(res.status).toBe(401);
        expect(res.body.code).toBe("INVALID_CREDENTIALS");
    });

    it("sets a password through the reset flow and then allows password login", async () => {
        const profile = makeProfile();
        vi.mocked(verifyGoogleIdToken).mockResolvedValue(profile);

        const signIn = await signInWithGoogle();
        expect(signIn.status).toBe(200);
        const id = trackUser(signIn);

        const forgot = await request(app)
            .post("/api/v1/auth/password/forgot")
            .send({ email: profile.email.toLowerCase() });

        expect(forgot.status).toBe(202);

        const code = lastOtpCode();
        const reset = await request(app)
            .post("/api/v1/auth/password/reset")
            .send({
                email: profile.email.toLowerCase(),
                code,
                password: NEW_PASSWORD,
            });

        expect(reset.status).toBe(200);

        const [user] = await db.select().from(users).where(eq(users.id, id));
        expect(user.passwordHash).not.toBeNull();

        const login = await loginLocal(
            profile.email.toLowerCase(),
            NEW_PASSWORD
        );
        expect(login.status).toBe(200);
    });
});

afterAll(async () => {
    const ids = [...createdUserIds];

    if (ids.length > 0) {
        await db.delete(auditLogs).where(inArray(auditLogs.actorUserId, ids));
        await db.delete(users).where(inArray(users.id, ids));
    }

    await pool.end();
});
