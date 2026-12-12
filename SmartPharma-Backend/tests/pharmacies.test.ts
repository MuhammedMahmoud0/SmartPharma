import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import request from "supertest";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import app from "../src/app";
import { env } from "../src/config/env";
import { db, pool } from "../src/db";
import {
    auditLogs,
    pharmacies,
    pharmacyMemberships,
    users,
} from "../src/db/schema";
import { signAccessToken } from "../src/lib/jwt";

const createdUserIds = new Set<string>();
const createdPharmacyIds = new Set<string>();

const execFileAsync = promisify(execFile);
const TSX_BIN = join(process.cwd(), "node_modules", ".bin", "tsx");
const PROMOTE_SCRIPT = join(
    process.cwd(),
    "src",
    "scripts",
    "promote-super-admin.ts"
);

function uniqueSuffix(): string {
    return `${Date.now().toString(36)}${Math.random()
        .toString(36)
        .slice(2, 8)}`;
}

function uniqueEmail(prefix = "phase6"): string {
    return `${prefix}.${uniqueSuffix()}@smartpharma.dev`;
}

function uniqueLicense(): string {
    return `LIC-${uniqueSuffix()}`;
}

async function createUser(
    options: {
        globalRole?: "USER" | "SUPER_ADMIN";
        isEmailVerified?: boolean;
        isActive?: boolean;
    } = {}
) {
    const suffix = uniqueSuffix();
    const [user] = await db
        .insert(users)
        .values({
            firstName: "Test",
            lastName: "Pharmacy",
            email: uniqueEmail(),
            passwordHash: null,
            phone: null,
            globalRole: options.globalRole ?? "USER",
            isEmailVerified: options.isEmailVerified ?? true,
            isActive: options.isActive ?? true,
        })
        .returning();

    createdUserIds.add(user.id);

    return {
        ...user,
        token: signAccessToken(user.id),
        suffix,
    };
}

async function addMembership(
    userId: string,
    pharmacyId: string,
    role: "OWNER" | "ADMIN" | "PHARMACIST" | "INVENTORY_MANAGER",
    status: "PENDING" | "ACTIVE" | "SUSPENDED" = "ACTIVE"
) {
    const [membership] = await db
        .insert(pharmacyMemberships)
        .values({ userId, pharmacyId, role, status })
        .returning();

    return membership;
}

async function createActivePharmacy(
    ownerId: string,
    overrides: Record<string, unknown> = {}
) {
    const suffix = uniqueSuffix();
    const [pharmacy] = await db
        .insert(pharmacies)
        .values({
            name: `Active Pharmacy ${suffix}`,
            slug: `active-pharmacy-${suffix}`,
            description: "Active fixture",
            phone: "+20100000000",
            email: `active.${suffix}@smartpharma.dev`,
            address: "1 Active Street",
            city: "Cairo",
            licenseNumber: uniqueLicense(),
            status: "ACTIVE",
            ...overrides,
        })
        .returning();

    createdPharmacyIds.add(pharmacy.id);

    const membership = await addMembership(ownerId, pharmacy.id, "OWNER");

    return { pharmacy, membership };
}

function pharmacyPayload(overrides: Record<string, unknown> = {}) {
    const suffix = uniqueSuffix();

    return {
        name: `Nile Pharmacy ${suffix}`,
        description: "Community pharmacy",
        logoUrl: "https://cdn.smartpharma.dev/logo.png",
        phone: "+20100000000",
        email: `contact.${suffix}@smartpharma.dev`,
        address: "12 Nile Street",
        city: "Cairo",
        licenseNumber: uniqueLicense(),
        ...overrides,
    };
}

async function createPharmacy(
    token: string,
    overrides: Record<string, unknown> = {}
) {
    const res = await request(app)
        .post("/api/v1/pharmacies")
        .set("Authorization", `Bearer ${token}`)
        .send(pharmacyPayload(overrides));

    if (res.status === 201) {
        createdPharmacyIds.add(res.body.data.pharmacy.id as string);
    }

    return res;
}

function getMine(token: string) {
    return request(app)
        .get("/api/v1/pharmacies/mine")
        .set("Authorization", `Bearer ${token}`);
}

function getCurrent(token: string, pharmacyId: string) {
    return request(app)
        .get("/api/v1/pharmacies/current")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId);
}

function patchCurrent(
    token: string,
    pharmacyId: string,
    body: Record<string, unknown>
) {
    return request(app)
        .patch("/api/v1/pharmacies/current")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId)
        .send(body);
}

function listAdminPharmacies(
    token: string,
    query: Record<string, string | number> = {}
) {
    return request(app)
        .get("/api/v1/admin/pharmacies")
        .set("Authorization", `Bearer ${token}`)
        .query(query);
}

function approvePharmacy(token: string, pharmacyId: string) {
    return request(app)
        .post(`/api/v1/admin/pharmacies/${pharmacyId}/approve`)
        .set("Authorization", `Bearer ${token}`);
}

function rejectPharmacy(token: string, pharmacyId: string, reason: string) {
    return request(app)
        .post(`/api/v1/admin/pharmacies/${pharmacyId}/reject`)
        .set("Authorization", `Bearer ${token}`)
        .send({ reason });
}

function resubmitPharmacy(
    token: string,
    pharmacyId: string,
    body: Record<string, unknown> = {}
) {
    return request(app)
        .post(`/api/v1/pharmacies/${pharmacyId}/resubmit`)
        .set("Authorization", `Bearer ${token}`)
        .send(body);
}

async function createRejectedPharmacy(
    ownerId: string,
    reason = "Original rejection",
    reviewedByUserId: string | null = null
) {
    const { pharmacy, membership } = await createActivePharmacy(ownerId, {
        status: "REJECTED",
        reviewNote: reason,
        reviewedAt: new Date(),
        reviewedByUserId,
    });

    return { pharmacy, membership };
}

async function countPendingForUser(userId: string): Promise<number> {
    const [row] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(pharmacies)
        .innerJoin(
            pharmacyMemberships,
            eq(pharmacies.id, pharmacyMemberships.pharmacyId)
        )
        .where(
            and(
                eq(pharmacyMemberships.userId, userId),
                eq(pharmacyMemberships.role, "OWNER"),
                eq(pharmacies.status, "PENDING")
            )
        );

    return row?.count ?? 0;
}

async function auditsFor(action: string, entityId: string) {
    return db
        .select()
        .from(auditLogs)
        .where(
            and(eq(auditLogs.action, action), eq(auditLogs.entityId, entityId))
        );
}

async function runPromoteScript(email: string) {
    const databaseUrl = process.env.DATABASE_URL;

    if (!databaseUrl) {
        throw new Error("DATABASE_URL is required for the promote-script test");
    }

    if (!new URL(databaseUrl).pathname.endsWith("_test")) {
        throw new Error(
            "Refusing to run promote-super-admin.ts against a non-test database"
        );
    }

    try {
        const { stdout, stderr } = await execFileAsync(
            TSX_BIN,
            [PROMOTE_SCRIPT, email],
            {
                cwd: process.cwd(),
                env: {
                    ...process.env,
                    DATABASE_URL: databaseUrl,
                    NODE_ENV: process.env.NODE_ENV ?? "test",
                },
                timeout: 30_000,
            }
        );

        return { code: 0, stdout, stderr };
    } catch (error) {
        const execError = error as {
            code?: number | string;
            stdout?: string;
            stderr?: string;
        };

        return {
            code: typeof execError.code === "number" ? execError.code : 1,
            stdout: execError.stdout ?? "",
            stderr: execError.stderr ?? "",
        };
    }
}

describe("POST /api/v1/pharmacies", () => {
    it("creates a pending pharmacy with an active OWNER membership and audit", async () => {
        const owner = await createUser();
        const input = pharmacyPayload();

        const res = await createPharmacy(owner.token, input);

        expect(res.status).toBe(201);
        expect(res.body.data.pharmacy.status).toBe("PENDING");
        expect(res.body.data.membership.role).toBe("OWNER");
        expect(res.body.data.membership.status).toBe("ACTIVE");
        expect(res.body.data.membership.userId).toBe(owner.id);

        const [audit] = await auditsFor(
            "pharmacy.created",
            res.body.data.pharmacy.id
        );

        expect(audit?.actorUserId).toBe(owner.id);
        expect(audit?.entityId).toBe(res.body.data.pharmacy.id);
    });

    it("rejects an unverified user", async () => {
        const owner = await createUser({ isEmailVerified: false });
        const input = pharmacyPayload();

        const res = await createPharmacy(owner.token, input);

        expect(res.status).toBe(403);
        expect(res.body.code).toBe("EMAIL_NOT_VERIFIED");

        const rows = await db
            .select({ id: pharmacies.id })
            .from(pharmacies)
            .where(eq(pharmacies.licenseNumber, input.licenseNumber as string));

        expect(rows).toHaveLength(0);
    });

    it("returns 409 for a duplicate license number", async () => {
        const owner = await createUser();
        const first = pharmacyPayload();

        expect((await createPharmacy(owner.token, first)).status).toBe(201);

        const res = await createPharmacy(owner.token, {
            name: `Other Pharmacy ${uniqueSuffix()}`,
            licenseNumber: first.licenseNumber,
        });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("LICENSE_NUMBER_ALREADY_EXISTS");
    });

    it("uses a random fallback slug for Arabic names", async () => {
        const owner = await createUser();

        const first = await createPharmacy(owner.token, {
            name: "صيدلية النور",
        });
        const second = await createPharmacy(owner.token, {
            name: "صيدلية النور",
        });

        expect(first.status).toBe(201);
        expect(second.status).toBe(201);
        expect(first.body.data.pharmacy.slug).toMatch(/^pharmacy-[a-f0-9]{8}$/);
        expect(second.body.data.pharmacy.slug).toMatch(
            /^pharmacy-[a-f0-9]{8}$/
        );
        expect(first.body.data.pharmacy.slug).not.toBe(
            second.body.data.pharmacy.slug
        );
    });

    it("retries slug collisions", async () => {
        const owner = await createUser();
        const name = `Duplicate Slug ${uniqueSuffix()}`;

        const first = await createPharmacy(owner.token, { name });
        const second = await createPharmacy(owner.token, { name });

        expect(first.status).toBe(201);
        expect(second.status).toBe(201);
        expect(second.body.data.pharmacy.slug).toBe(
            `${first.body.data.pharmacy.slug}-2`
        );
    });

    it("rejects non-https logo URLs", async () => {
        const owner = await createUser();

        const invalid = await createPharmacy(owner.token, {
            logoUrl: "http://example.com/logo.png",
        });
        const valid = await createPharmacy(owner.token, {
            logoUrl: "https://example.com/logo.png",
        });

        expect(invalid.status).toBe(400);
        expect(invalid.body.code).toBe("VALIDATION_ERROR");
        expect(valid.status).toBe(201);
    });

    it("rejects unknown create fields", async () => {
        const owner = await createUser();

        const res = await createPharmacy(owner.token, {
            status: "ACTIVE",
        });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe("VALIDATION_ERROR");
    });
});

describe("GET /api/v1/pharmacies/mine", () => {
    it("returns only the caller's memberships and a rejectionReason", async () => {
        const userA = await createUser();
        const userB = await createUser();
        const admin = await createUser({ globalRole: "SUPER_ADMIN" });

        const first = await createPharmacy(userA.token);
        const second = await createPharmacy(userB.token);
        const reason = "License image is unclear";

        expect(first.status).toBe(201);
        expect(second.status).toBe(201);

        const rejected = await rejectPharmacy(
            admin.token,
            second.body.data.pharmacy.id,
            reason
        );
        expect(rejected.status).toBe(200);

        const mineA = await getMine(userA.token);
        const mineB = await getMine(userB.token);

        expect(mineA.status).toBe(200);
        expect(mineA.body.data.pharmacies).toHaveLength(1);
        expect(mineA.body.data.pharmacies[0].pharmacy.id).toBe(
            first.body.data.pharmacy.id
        );
        expect(mineA.body.data.pharmacies[0].rejectionReason).toBeNull();

        expect(mineB.status).toBe(200);
        expect(mineB.body.data.pharmacies).toHaveLength(1);
        expect(mineB.body.data.pharmacies[0].pharmacy.id).toBe(
            second.body.data.pharmacy.id
        );
        expect(mineB.body.data.pharmacies[0].rejectionReason).toBe(reason);

        const [audit] = await auditsFor(
            "pharmacy.rejected",
            second.body.data.pharmacy.id
        );

        expect(audit?.actorUserId).toBe(admin.id);
        expect(audit?.entityId).toBe(second.body.data.pharmacy.id);
        expect(audit?.metadata).toEqual(expect.objectContaining({ reason }));
    });
});

describe("GET /api/v1/pharmacies/current", () => {
    it("blocks a pending pharmacy until approval", async () => {
        const owner = await createUser();
        const admin = await createUser({ globalRole: "SUPER_ADMIN" });

        const created = await createPharmacy(owner.token);
        expect(created.status).toBe(201);
        const pharmacyId = created.body.data.pharmacy.id as string;

        const pending = await getCurrent(owner.token, pharmacyId);
        expect(pending.status).toBe(403);
        expect(pending.body.code).toBe("PHARMACY_NOT_ACTIVE");

        const approved = await approvePharmacy(admin.token, pharmacyId);
        expect(approved.status).toBe(200);

        const active = await getCurrent(owner.token, pharmacyId);
        expect(active.status).toBe(200);
        expect(active.body.data.pharmacy.status).toBe("ACTIVE");
    });
});

describe("PATCH /api/v1/pharmacies/current", () => {
    it("lets an OWNER update allowed fields", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        const res = await patchCurrent(owner.token, pharmacy.id, {
            name: "Updated Pharmacy",
            city: "Giza",
            description: "Updated description",
        });

        expect(res.status).toBe(200);
        expect(res.body.data.pharmacy.name).toBe("Updated Pharmacy");
        expect(res.body.data.pharmacy.city).toBe("Giza");
        expect(res.body.data.pharmacy.description).toBe("Updated description");
    });

    it("forbids a PHARMACIST from updating", async () => {
        const owner = await createUser();
        const pharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(pharmacist.id, pharmacy.id, "PHARMACIST");

        const res = await patchCurrent(pharmacist.token, pharmacy.id, {
            city: "Giza",
        });

        expect(res.status).toBe(403);
        expect(res.body.code).toBe("ROLE_FORBIDDEN");
    });

    it("forbids a non-member from updating", async () => {
        const owner = await createUser();
        const outsider = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        const res = await patchCurrent(outsider.token, pharmacy.id, {
            city: "Giza",
        });

        expect(res.status).toBe(403);
        expect(res.body.code).toBe("TENANT_ACCESS_DENIED");
    });

    it("rejects immutable and review fields as unknown", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        const forbiddenFields: Record<string, string> = {
            status: "ACTIVE",
            slug: "taken-slug",
            licenseNumber: "LIC-TAKEN",
            id: randomUUID(),
            reviewNote: "nope",
            reviewedAt: new Date().toISOString(),
            reviewedByUserId: randomUUID(),
        };

        for (const [field, value] of Object.entries(forbiddenFields)) {
            const res = await patchCurrent(owner.token, pharmacy.id, {
                [field]: value,
            });

            expect(res.status).toBe(400);
            expect(res.body.code).toBe("VALIDATION_ERROR");
        }
    });
});

describe("admin pharmacy review", () => {
    it("lists and filters pharmacies for a SUPER_ADMIN", async () => {
        const admin = await createUser({ globalRole: "SUPER_ADMIN" });
        const owner = await createUser();

        const pending = await createPharmacy(owner.token, {
            name: `Filter Pending ${uniqueSuffix()}`,
        });
        await createActivePharmacy(owner.id, {
            name: `Filter Active ${uniqueSuffix()}`,
        });
        const rejected = await createPharmacy(owner.token, {
            name: `Filter Rejected ${uniqueSuffix()}`,
        });

        await rejectPharmacy(
            admin.token,
            rejected.body.data.pharmacy.id,
            "Missing document"
        );

        const query = pending.body.data.pharmacy.name as string;
        const res = await listAdminPharmacies(admin.token, {
            status: "PENDING",
            q: query,
            limit: 1,
        });

        expect(res.status).toBe(200);
        expect(res.body.data.pharmacies).toHaveLength(1);
        expect(res.body.data.pharmacies[0].id).toBe(
            pending.body.data.pharmacy.id
        );
        expect(res.body.data.pagination.page).toBe(1);
        expect(res.body.data.pagination.limit).toBe(1);
        expect(res.body.data.pagination.total).toBeGreaterThanOrEqual(1);

        const unknownQuery = await listAdminPharmacies(admin.token, {
            status: "PENDING",
            unexpected: "value",
        });

        expect(unknownQuery.status).toBe(400);
        expect(unknownQuery.body.code).toBe("VALIDATION_ERROR");
    });

    it("forbids a regular USER on every admin endpoint", async () => {
        const user = await createUser();
        const pharmacyId = randomUUID();

        const list = await listAdminPharmacies(user.token);
        const approve = await approvePharmacy(user.token, pharmacyId);
        const reject = await rejectPharmacy(user.token, pharmacyId, "No");

        expect(list.status).toBe(403);
        expect(approve.status).toBe(403);
        expect(reject.status).toBe(403);
    });

    it("rejects empty, whitespace-only, short, and too-long rejection reasons", async () => {
        const admin = await createUser({ globalRole: "SUPER_ADMIN" });
        const owner = await createUser();
        const created = await createPharmacy(owner.token);

        expect(created.status).toBe(201);

        const pharmacyId = created.body.data.pharmacy.id as string;
        const invalidReasons = ["", "   ", "abcd", "x".repeat(501)];

        for (const reason of invalidReasons) {
            const res = await rejectPharmacy(admin.token, pharmacyId, reason);

            expect(res.status).toBe(400);
            expect(res.body.code).toBe("VALIDATION_ERROR");
        }
    });

    it("returns 404 for an unknown pharmacy", async () => {
        const admin = await createUser({ globalRole: "SUPER_ADMIN" });

        const res = await approvePharmacy(admin.token, randomUUID());

        expect(res.status).toBe(404);
        expect(res.body.code).toBe("PHARMACY_NOT_FOUND");
    });

    it("approves atomically and gives the loser a 409", async () => {
        const admin = await createUser({ globalRole: "SUPER_ADMIN" });
        const owner = await createUser();

        const created = await createPharmacy(owner.token);
        expect(created.status).toBe(201);
        const pharmacyId = created.body.data.pharmacy.id as string;

        const [first, second] = await Promise.all([
            approvePharmacy(admin.token, pharmacyId),
            approvePharmacy(admin.token, pharmacyId),
        ]);

        expect([first.status, second.status].sort((a, b) => a - b)).toEqual([
            200, 409,
        ]);

        const conflict = [first, second].find((res) => res.status === 409);

        expect(conflict?.body.code).toBe("PHARMACY_ALREADY_REVIEWED");

        const [row] = await db
            .select()
            .from(pharmacies)
            .where(eq(pharmacies.id, pharmacyId));

        expect(row.status).toBe("ACTIVE");
        expect(row.reviewedAt).toBeInstanceOf(Date);
        expect(row.reviewedByUserId).toBe(admin.id);

        const audits = await auditsFor("pharmacy.approved", pharmacyId);

        expect(audits).toHaveLength(1);
        expect(audits[0].actorUserId).toBe(admin.id);
        expect(audits[0].entityId).toBe(pharmacyId);
    });
});

describe("POST /api/v1/pharmacies/:id/resubmit", () => {
    it("resubmits a rejected pharmacy, clears review fields, and allows approval", async () => {
        const admin = await createUser({ globalRole: "SUPER_ADMIN" });
        const owner = await createUser();
        const name = `Resubmit Pharmacy ${uniqueSuffix()}`;

        const created = await createPharmacy(owner.token, {
            name,
            city: "Cairo",
        });
        expect(created.status).toBe(201);

        const pharmacyId = created.body.data.pharmacy.id as string;
        const reason = "Address proof is missing";

        expect(
            (await rejectPharmacy(admin.token, pharmacyId, reason)).status
        ).toBe(200);

        const resubmitted = await resubmitPharmacy(owner.token, pharmacyId, {
            name: `Resubmitted ${uniqueSuffix()}`,
            city: "Giza",
        });

        expect(resubmitted.status).toBe(200);
        expect(resubmitted.body.data.pharmacy.status).toBe("PENDING");
        expect(resubmitted.body.data.pharmacy.reviewNote).toBeNull();
        expect(resubmitted.body.data.pharmacy.reviewedAt).toBeNull();
        expect(resubmitted.body.data.pharmacy.reviewedByUserId).toBeNull();
        expect(resubmitted.body.data.pharmacy.city).toBe("Giza");

        const mine = await getMine(owner.token);
        const mineRow = mine.body.data.pharmacies.find(
            (row: { pharmacy: { id: string } }) =>
                row.pharmacy.id === pharmacyId
        );

        expect(mineRow.rejectionReason).toBeNull();

        const pendingList = await listAdminPharmacies(admin.token, {
            status: "PENDING",
            q: resubmitted.body.data.pharmacy.name,
            limit: 10,
        });

        expect(pendingList.status).toBe(200);
        expect(
            pendingList.body.data.pharmacies.some(
                (pharmacy: { id: string }) => pharmacy.id === pharmacyId
            )
        ).toBe(true);

        const approved = await approvePharmacy(admin.token, pharmacyId);

        expect(approved.status).toBe(200);
        expect(approved.body.data.pharmacy.status).toBe("ACTIVE");
    });

    it("allows a corrected license and rejects a license used elsewhere", async () => {
        const admin = await createUser({ globalRole: "SUPER_ADMIN" });
        const owner = await createUser();
        const originalLicense = uniqueLicense();

        const created = await createPharmacy(owner.token, {
            licenseNumber: originalLicense,
        });
        expect(created.status).toBe(201);

        const pharmacyId = created.body.data.pharmacy.id as string;
        const other = await createActivePharmacy(owner.id);

        await rejectPharmacy(admin.token, pharmacyId, "Wrong license number");

        const conflict = await resubmitPharmacy(owner.token, pharmacyId, {
            licenseNumber: other.pharmacy.licenseNumber,
        });

        expect(conflict.status).toBe(409);
        expect(conflict.body.code).toBe("LICENSE_NUMBER_ALREADY_EXISTS");

        const [stillRejected] = await db
            .select()
            .from(pharmacies)
            .where(eq(pharmacies.id, pharmacyId));

        expect(stillRejected.status).toBe("REJECTED");
        expect(stillRejected.licenseNumber).toBe(originalLicense);

        const correctedLicense = uniqueLicense();
        const corrected = await resubmitPharmacy(owner.token, pharmacyId, {
            licenseNumber: correctedLicense,
        });

        expect(corrected.status).toBe(200);
        expect(corrected.body.data.pharmacy.status).toBe("PENDING");
        expect(corrected.body.data.pharmacy.licenseNumber).toBe(
            correctedLicense
        );
    });

    it("returns 409 for a PENDING or ACTIVE pharmacy", async () => {
        const owner = await createUser();

        const pending = await createPharmacy(owner.token);
        expect(pending.status).toBe(201);

        const pendingResubmit = await resubmitPharmacy(
            owner.token,
            pending.body.data.pharmacy.id,
            { city: "Giza" }
        );

        expect(pendingResubmit.status).toBe(409);
        expect(pendingResubmit.body.code).toBe("PHARMACY_NOT_REJECTED");

        const { pharmacy: active } = await createActivePharmacy(owner.id);
        const activeResubmit = await resubmitPharmacy(owner.token, active.id, {
            city: "Giza",
        });

        expect(activeResubmit.status).toBe(409);
        expect(activeResubmit.body.code).toBe("PHARMACY_NOT_REJECTED");
    });

    it("hides the pharmacy from non-owners and blocks unverified users", async () => {
        const owner = await createUser();
        const adminMember = await createUser();
        const nonMember = await createUser();

        const { pharmacy } = await createRejectedPharmacy(owner.id);
        await addMembership(adminMember.id, pharmacy.id, "ADMIN");

        const nonOwner = await resubmitPharmacy(
            adminMember.token,
            pharmacy.id,
            { city: "Giza" }
        );

        expect(nonOwner.status).toBe(404);
        expect(nonOwner.body.code).toBe("PHARMACY_NOT_FOUND");

        const outsider = await resubmitPharmacy(nonMember.token, pharmacy.id, {
            city: "Giza",
        });

        expect(outsider.status).toBe(404);
        expect(outsider.body.code).toBe("PHARMACY_NOT_FOUND");

        const unverifiedOwner = await createUser({ isEmailVerified: false });
        const { pharmacy: unverifiedPharmacy } = await createRejectedPharmacy(
            unverifiedOwner.id
        );

        const unverified = await resubmitPharmacy(
            unverifiedOwner.token,
            unverifiedPharmacy.id,
            { city: "Giza" }
        );

        expect(unverified.status).toBe(403);
        expect(unverified.body.code).toBe("EMAIL_NOT_VERIFIED");
    });

    it("rejects immutable and review fields as unknown", async () => {
        const owner = await createUser();
        const { pharmacy } = await createRejectedPharmacy(owner.id);

        const forbiddenFields: Record<string, string> = {
            slug: "taken-slug",
            status: "PENDING",
            id: randomUUID(),
            ownerId: randomUUID(),
            reviewNote: "nope",
            reviewedAt: new Date().toISOString(),
            reviewedByUserId: randomUUID(),
        };

        for (const [field, value] of Object.entries(forbiddenFields)) {
            const res = await resubmitPharmacy(owner.token, pharmacy.id, {
                [field]: value,
            });

            expect(res.status).toBe(400);
            expect(res.body.code).toBe("VALIDATION_ERROR");
        }
    });

    it("audits the previous rejection reason and changed field names", async () => {
        const owner = await createUser();
        const reason = "License document is expired";
        const { pharmacy } = await createRejectedPharmacy(owner.id, reason);

        const res = await resubmitPharmacy(owner.token, pharmacy.id, {
            name: "Changed Resubmit Name",
            city: "Alexandria",
        });

        expect(res.status).toBe(200);

        const audits = await auditsFor("pharmacy.resubmitted", pharmacy.id);

        expect(audits).toHaveLength(1);
        expect(audits[0].actorUserId).toBe(owner.id);
        expect(audits[0].entityId).toBe(pharmacy.id);
        expect(audits[0].metadata).toEqual(
            expect.objectContaining({
                previousRejectionReason: reason,
                changedFields: expect.arrayContaining(["name", "city"]),
            })
        );
    });

    it("allows only one concurrent resubmit", async () => {
        const owner = await createUser();
        const { pharmacy } = await createRejectedPharmacy(owner.id);

        const [first, second] = await Promise.all([
            resubmitPharmacy(owner.token, pharmacy.id, { city: "Giza" }),
            resubmitPharmacy(owner.token, pharmacy.id, { city: "Alexandria" }),
        ]);

        expect([first.status, second.status].sort((a, b) => a - b)).toEqual([
            200, 409,
        ]);

        const conflict = [first, second].find((res) => res.status === 409);

        expect(conflict?.body.code).toBe("PHARMACY_NOT_REJECTED");

        const [row] = await db
            .select()
            .from(pharmacies)
            .where(eq(pharmacies.id, pharmacy.id));

        expect(row.status).toBe("PENDING");
        expect(
            await auditsFor("pharmacy.resubmitted", pharmacy.id)
        ).toHaveLength(1);
    });
});

describe("pending pharmacy creation cap", () => {
    it("returns 409 for a fourth pending pharmacy and frees slots on review", async () => {
        const admin = await createUser({ globalRole: "SUPER_ADMIN" });
        const owner = await createUser();

        const first = await createPharmacy(owner.token);
        const second = await createPharmacy(owner.token);
        const third = await createPharmacy(owner.token);

        expect(first.status).toBe(201);
        expect(second.status).toBe(201);
        expect(third.status).toBe(201);
        expect(await countPendingForUser(owner.id)).toBe(3);

        const fourth = await createPharmacy(owner.token);

        expect(fourth.status).toBe(409);
        expect(fourth.body.code).toBe("TOO_MANY_PENDING_PHARMACIES");
        expect(await countPendingForUser(owner.id)).toBe(3);

        const approved = await approvePharmacy(
            admin.token,
            first.body.data.pharmacy.id
        );

        expect(approved.status).toBe(200);
        expect(await countPendingForUser(owner.id)).toBe(2);

        const fourthAgain = await createPharmacy(owner.token);

        expect(fourthAgain.status).toBe(201);
        expect(await countPendingForUser(owner.id)).toBe(3);

        const rejected = await rejectPharmacy(
            admin.token,
            second.body.data.pharmacy.id,
            "Missing document"
        );

        expect(rejected.status).toBe(200);
        expect(await countPendingForUser(owner.id)).toBe(2);

        const fifth = await createPharmacy(owner.token);

        expect(fifth.status).toBe(201);
        expect(await countPendingForUser(owner.id)).toBe(3);
    });

    it("serializes concurrent creations at the cap", async () => {
        const owner = await createUser();

        const first = await createPharmacy(owner.token);
        const second = await createPharmacy(owner.token);

        expect(first.status).toBe(201);
        expect(second.status).toBe(201);

        const [left, right] = await Promise.all([
            createPharmacy(owner.token),
            createPharmacy(owner.token),
        ]);

        expect([left.status, right.status].sort((a, b) => a - b)).toEqual([
            201, 409,
        ]);

        const conflict = [left, right].find((res) => res.status === 409);

        expect(conflict?.body.code).toBe("TOO_MANY_PENDING_PHARMACIES");
        expect(await countPendingForUser(owner.id)).toBe(3);
    });

    it("blocks a resubmit that would exceed the cap", async () => {
        const admin = await createUser({ globalRole: "SUPER_ADMIN" });
        const owner = await createUser();

        const first = await createPharmacy(owner.token);
        const second = await createPharmacy(owner.token);
        const third = await createPharmacy(owner.token);

        expect(first.status).toBe(201);
        expect(second.status).toBe(201);
        expect(third.status).toBe(201);

        await rejectPharmacy(
            admin.token,
            third.body.data.pharmacy.id,
            "Fix the address"
        );

        expect(await countPendingForUser(owner.id)).toBe(2);

        const fourth = await createPharmacy(owner.token);
        expect(fourth.status).toBe(201);
        expect(await countPendingForUser(owner.id)).toBe(3);

        const blocked = await resubmitPharmacy(
            owner.token,
            third.body.data.pharmacy.id,
            { city: "Giza" }
        );

        expect(blocked.status).toBe(409);
        expect(blocked.body.code).toBe("TOO_MANY_PENDING_PHARMACIES");

        const [stillRejected] = await db
            .select()
            .from(pharmacies)
            .where(eq(pharmacies.id, third.body.data.pharmacy.id));

        expect(stillRejected.status).toBe("REJECTED");

        const approved = await approvePharmacy(
            admin.token,
            first.body.data.pharmacy.id
        );

        expect(approved.status).toBe(200);
        expect(await countPendingForUser(owner.id)).toBe(2);

        const resubmitted = await resubmitPharmacy(
            owner.token,
            third.body.data.pharmacy.id,
            { city: "Giza" }
        );

        expect(resubmitted.status).toBe(200);
        expect(resubmitted.body.data.pharmacy.status).toBe("PENDING");
        expect(await countPendingForUser(owner.id)).toBe(3);
    });
});

describe("pharmacy creation rate limit", () => {
    it("returns 429 on the sixth POST for the same user, not for another user", async () => {
        const owner = await createUser();

        env.RATE_LIMIT_ENABLED = true;

        try {
            for (let attempt = 0; attempt < 5; attempt += 1) {
                const res = await createPharmacy(owner.token);

                expect(res.status).not.toBe(429);
            }

            const blocked = await createPharmacy(owner.token);

            expect(blocked.status).toBe(429);
            expect(blocked.body.code).toBe("RATE_LIMITED");
            expect(blocked.headers["retry-after"]).toBeDefined();
            expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);

            const other = await createUser();
            const otherRes = await createPharmacy(other.token);

            expect(otherRes.status).toBe(201);
        } finally {
            env.RATE_LIMIT_ENABLED = false;
        }
    });

    it("does not consume the budget for invalid bodies", async () => {
        const owner = await createUser();

        env.RATE_LIMIT_ENABLED = true;

        try {
            for (let attempt = 0; attempt < 6; attempt += 1) {
                const res = await request(app)
                    .post("/api/v1/pharmacies")
                    .set("Authorization", `Bearer ${owner.token}`)
                    .send({ name: "x" });

                expect(res.status).toBe(400);
                expect(res.body.code).toBe("VALIDATION_ERROR");
            }
        } finally {
            env.RATE_LIMIT_ENABLED = false;
        }
    });
});

describe("promote-super-admin script", () => {
    it("promotes, is idempotent, audits, and refuses missing users against the test database", async () => {
        const user = await createUser();

        const first = await runPromoteScript(user.email);

        expect(first.code).toBe(0);
        expect(first.stdout).toContain("Promoted");

        const [promoted] = await db
            .select()
            .from(users)
            .where(eq(users.id, user.id));

        expect(promoted.globalRole).toBe("SUPER_ADMIN");

        const audits = await auditsFor("user.promoted.super_admin", user.id);

        expect(audits).toHaveLength(1);
        expect(audits[0].actorUserId).toBeNull();
        expect(audits[0].entityId).toBe(user.id);
        expect(audits[0].metadata).toEqual(
            expect.objectContaining({ email: user.email })
        );

        const second = await runPromoteScript(user.email);

        expect(second.code).toBe(0);
        expect(second.stdout).toContain("already SUPER_ADMIN");
        expect(
            await auditsFor("user.promoted.super_admin", user.id)
        ).toHaveLength(1);

        const missing = await runPromoteScript(uniqueEmail("missing-promote"));

        expect(missing.code).toBe(1);
        expect(`${missing.stdout}${missing.stderr}`).toContain("No user found");
    });
});

afterAll(async () => {
    const userIds = [...createdUserIds];
    const pharmacyIds = [...createdPharmacyIds];

    if (userIds.length > 0 || pharmacyIds.length > 0) {
        const conditions = [];

        if (userIds.length > 0) {
            conditions.push(inArray(auditLogs.actorUserId, userIds));
            conditions.push(inArray(auditLogs.entityId, userIds));
        }
        if (pharmacyIds.length > 0) {
            conditions.push(inArray(auditLogs.pharmacyId, pharmacyIds));
        }

        await db.delete(auditLogs).where(or(...conditions));
    }

    if (userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds));
    }

    if (pharmacyIds.length > 0) {
        await db.delete(pharmacies).where(inArray(pharmacies.id, pharmacyIds));
    }

    await pool.end();
});
