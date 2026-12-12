import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import app from "../src/app";
import { env } from "../src/config/env";
import { db, pool } from "../src/db";
import {
    auditLogs,
    pharmacies,
    pharmacyInvitations,
    pharmacyMemberships,
    users,
} from "../src/db/schema";
import { signAccessToken } from "../src/lib/jwt";
import { sendMail } from "../src/lib/mailer";

vi.mock("../src/lib/mailer", () => ({
    sendMail: vi.fn(),
}));

const sendMailMock = vi.mocked(sendMail);

const createdUserIds = new Set<string>();
const createdPharmacyIds = new Set<string>();

function uniqueSuffix(): string {
    return `${Date.now().toString(36)}${Math.random()
        .toString(36)
        .slice(2, 8)}`;
}

function uniqueEmail(prefix = "invite"): string {
    return `${prefix}.${uniqueSuffix()}@smartpharma.dev`;
}

function uniqueLicense(): string {
    return `LIC-${uniqueSuffix()}`;
}

function newRawToken(): string {
    return `inv_${randomBytes(32).toString("base64url")}`;
}

function hashInvitationToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

type TestRole = "OWNER" | "ADMIN" | "PHARMACIST" | "INVENTORY_MANAGER";
type TestInvitationStatus = "PENDING" | "ACCEPTED" | "REVOKED" | "EXPIRED";

async function createUser(
    options: {
        isEmailVerified?: boolean;
        isActive?: boolean;
    } = {}
) {
    const [user] = await db
        .insert(users)
        .values({
            firstName: "Test",
            lastName: "Invitation",
            email: uniqueEmail(),
            passwordHash: null,
            phone: null,
            isEmailVerified: options.isEmailVerified ?? true,
            isActive: options.isActive ?? true,
        })
        .returning();

    createdUserIds.add(user.id);

    return {
        ...user,
        token: signAccessToken(user.id),
    };
}

async function addMembership(
    userId: string,
    pharmacyId: string,
    role: TestRole,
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

async function insertInvitation(options: {
    pharmacyId: string;
    email: string;
    invitedByUserId: string;
    role?: TestRole;
    token?: string;
    status?: TestInvitationStatus;
    expiresAt?: Date;
    acceptedAt?: Date | null;
    revokedAt?: Date | null;
}) {
    const token = options.token ?? newRawToken();
    const [invitation] = await db
        .insert(pharmacyInvitations)
        .values({
            pharmacyId: options.pharmacyId,
            email: options.email.toLowerCase(),
            role: options.role ?? "PHARMACIST",
            tokenHash: hashInvitationToken(token),
            status: options.status ?? "PENDING",
            invitedByUserId: options.invitedByUserId,
            expiresAt:
                options.expiresAt ??
                new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            acceptedAt: options.acceptedAt ?? null,
            revokedAt: options.revokedAt ?? null,
        })
        .returning();

    return { invitation, token };
}

function createInvitation(
    token: string,
    pharmacyId: string,
    body: Record<string, unknown>
) {
    return request(app)
        .post("/api/v1/pharmacies/current/invitations")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId)
        .send(body);
}

function listInvitations(token: string, pharmacyId: string) {
    return request(app)
        .get("/api/v1/pharmacies/current/invitations")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId);
}

function revokeInvitation(
    token: string,
    pharmacyId: string,
    invitationId: string
) {
    return request(app)
        .delete(`/api/v1/pharmacies/current/invitations/${invitationId}`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId);
}

function acceptInvitation(token: string, body: Record<string, unknown>) {
    return request(app)
        .post("/api/v1/invitations/accept")
        .set("Authorization", `Bearer ${token}`)
        .send(body);
}

function latestMailToken(): string {
    const call = sendMailMock.mock.calls.at(-1)?.[0];
    const haystack = `${call?.text ?? ""}\n${call?.html ?? ""}`;
    const match = haystack.match(/token=([A-Za-z0-9_-]+)/);

    if (!match) {
        throw new Error("Invitation token was not found in the email");
    }

    return match[1];
}

async function auditsFor(action: string, entityId: string) {
    return db
        .select()
        .from(auditLogs)
        .where(
            and(eq(auditLogs.action, action), eq(auditLogs.entityId, entityId))
        );
}

beforeEach(() => {
    sendMailMock.mockReset();
    sendMailMock.mockResolvedValue(undefined);
});

describe("POST /api/v1/pharmacies/current/invitations", () => {
    it("creates a pending invitation, emails the token, and never returns the token", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const email = uniqueEmail("new.pharmacist");

        const res = await createInvitation(owner.token, pharmacy.id, {
            email,
            role: "PHARMACIST",
        });

        expect(res.status).toBe(201);
        expect(res.body.data.emailSent).toBe(true);
        expect(res.body.data.invitation.status).toBe("PENDING");
        expect(res.body.data.invitation.email).toBe(email.toLowerCase());
        expect(res.body.data.invitation.role).toBe("PHARMACIST");
        expect(res.body.data.invitation.invitedByUserId).toBe(owner.id);
        expect(res.body.data.invitation.expiresAt).toBeDefined();

        expect(sendMailMock).toHaveBeenCalledTimes(1);
        expect(sendMailMock.mock.calls[0]?.[0]?.to).toBe(email.toLowerCase());

        const rawToken = latestMailToken();
        expect(JSON.stringify(res.body)).not.toContain(rawToken);
        expect(JSON.stringify(res.body)).not.toContain(
            hashInvitationToken(rawToken)
        );

        const [row] = await db
            .select()
            .from(pharmacyInvitations)
            .where(eq(pharmacyInvitations.id, res.body.data.invitation.id));

        expect(row.tokenHash).toBe(hashInvitationToken(rawToken));
        expect(row.email).toBe(email.toLowerCase());

        const audits = await auditsFor("pharmacy.invitation.created", row.id);

        expect(audits).toHaveLength(1);
        expect(audits[0].actorUserId).toBe(owner.id);
        expect(audits[0].pharmacyId).toBe(pharmacy.id);
        expect(JSON.stringify(audits[0].metadata)).not.toContain(rawToken);
    });

    it("normalizes mixed-case invitation emails to lowercase", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const mixedCaseEmail = "Mixed.Case.Pharmacist@Example.COM";

        const res = await createInvitation(owner.token, pharmacy.id, {
            email: mixedCaseEmail,
            role: "PHARMACIST",
        });

        expect(res.status).toBe(201);
        expect(res.body.data.invitation.email).toBe(
            mixedCaseEmail.toLowerCase()
        );

        const [row] = await db
            .select()
            .from(pharmacyInvitations)
            .where(eq(pharmacyInvitations.id, res.body.data.invitation.id));

        expect(row.email).toBe(mixedCaseEmail.toLowerCase());
    });

    it("lets an OWNER invite ADMIN and an ADMIN invite lower roles, but not ADMIN", async () => {
        const owner = await createUser();
        const admin = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(admin.id, pharmacy.id, "ADMIN");

        const inviteAdmin = await createInvitation(owner.token, pharmacy.id, {
            email: uniqueEmail("target.admin"),
            role: "ADMIN",
        });

        expect(inviteAdmin.status).toBe(201);

        const invitePharmacist = await createInvitation(
            admin.token,
            pharmacy.id,
            {
                email: uniqueEmail("target.pharmacist"),
                role: "PHARMACIST",
            }
        );

        expect(invitePharmacist.status).toBe(201);

        const inviteAdminAsAdmin = await createInvitation(
            admin.token,
            pharmacy.id,
            {
                email: uniqueEmail("target.admin.two"),
                role: "ADMIN",
            }
        );

        expect(inviteAdminAsAdmin.status).toBe(403);
        expect(inviteAdminAsAdmin.body.code).toBe("ROLE_FORBIDDEN");
    });

    it("rejects OWNER invitations and unknown fields", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        const ownerRole = await createInvitation(owner.token, pharmacy.id, {
            email: uniqueEmail("target.owner"),
            role: "OWNER",
        });

        expect(ownerRole.status).toBe(400);
        expect(ownerRole.body.code).toBe("VALIDATION_ERROR");

        const unknownField = await createInvitation(owner.token, pharmacy.id, {
            email: uniqueEmail("target.unknown"),
            role: "PHARMACIST",
            pharmacyId: pharmacy.id,
        });

        expect(unknownField.status).toBe(400);
        expect(unknownField.body.code).toBe("VALIDATION_ERROR");
    });

    it("rejects an email that already has a membership in any status", async () => {
        const owner = await createUser();
        const suspended = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(
            suspended.id,
            pharmacy.id,
            "PHARMACIST",
            "SUSPENDED"
        );

        const res = await createInvitation(owner.token, pharmacy.id, {
            email: suspended.email,
            role: "PHARMACIST",
        });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("USER_ALREADY_MEMBER");
    });

    it("rejects a duplicate pending invitation for the same email", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const email = uniqueEmail("duplicate");

        const first = await createInvitation(owner.token, pharmacy.id, {
            email,
            role: "PHARMACIST",
        });
        const second = await createInvitation(owner.token, pharmacy.id, {
            email,
            role: "PHARMACIST",
        });

        expect(first.status).toBe(201);
        expect(second.status).toBe(409);
        expect(second.body.code).toBe("INVITATION_ALREADY_PENDING");
    });

    it("allows a new invitation after the previous one expired", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const email = uniqueEmail("expired.retry");

        const old = await insertInvitation({
            pharmacyId: pharmacy.id,
            email,
            invitedByUserId: owner.id,
            expiresAt: new Date(Date.now() - 60_000),
        });

        const res = await createInvitation(owner.token, pharmacy.id, {
            email,
            role: "PHARMACIST",
        });

        expect(res.status).toBe(201);

        const [oldRow] = await db
            .select()
            .from(pharmacyInvitations)
            .where(eq(pharmacyInvitations.id, old.invitation.id));

        expect(oldRow.status).toBe("EXPIRED");
    });

    it("enforces the 20 pending invitation cap", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        for (let index = 0; index < 20; index += 1) {
            await insertInvitation({
                pharmacyId: pharmacy.id,
                email: uniqueEmail(`cap.${index}`),
                invitedByUserId: owner.id,
            });
        }

        const res = await createInvitation(owner.token, pharmacy.id, {
            email: uniqueEmail("cap.overflow"),
            role: "PHARMACIST",
        });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("TOO_MANY_PENDING_INVITATIONS");
    });

    it("keeps invitations scoped to the current pharmacy", async () => {
        const ownerA = await createUser();
        const ownerB = await createUser();
        const { pharmacy: pharmacyA } = await createActivePharmacy(ownerA.id);
        const { pharmacy: pharmacyB } = await createActivePharmacy(ownerB.id);

        const created = await createInvitation(ownerA.token, pharmacyA.id, {
            email: uniqueEmail("scoped"),
            role: "PHARMACIST",
        });

        expect(created.status).toBe(201);

        const listA = await listInvitations(ownerA.token, pharmacyA.id);
        const listB = await listInvitations(ownerB.token, pharmacyB.id);

        expect(listA.body.data.invitations).toHaveLength(1);
        expect(listB.body.data.invitations).toHaveLength(0);

        const crossRevoke = await revokeInvitation(
            ownerB.token,
            pharmacyB.id,
            created.body.data.invitation.id
        );

        expect(crossRevoke.status).toBe(404);
        expect(crossRevoke.body.code).toBe("INVITATION_NOT_FOUND");
    });

    it("returns 201 with emailSent false when mail delivery fails", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const email = uniqueEmail("mail.failure");

        sendMailMock.mockRejectedValueOnce(new Error("smtp is down"));

        const res = await createInvitation(owner.token, pharmacy.id, {
            email,
            role: "PHARMACIST",
        });

        expect(res.status).toBe(201);
        expect(res.body.data.emailSent).toBe(false);
        expect(JSON.stringify(res.body)).not.toContain("inv_");

        const [row] = await db
            .select()
            .from(pharmacyInvitations)
            .where(eq(pharmacyInvitations.id, res.body.data.invitation.id));

        expect(row.status).toBe("PENDING");
        expect(row.email).toBe(email);
    });

    it("forbids non-admin members and outsiders", async () => {
        const owner = await createUser();
        const pharmacist = await createUser();
        const outsider = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(pharmacist.id, pharmacy.id, "PHARMACIST");

        const member = await createInvitation(pharmacist.token, pharmacy.id, {
            email: uniqueEmail("forbidden.member"),
            role: "PHARMACIST",
        });
        const nonMember = await createInvitation(outsider.token, pharmacy.id, {
            email: uniqueEmail("forbidden.outsider"),
            role: "PHARMACIST",
        });

        expect(member.status).toBe(403);
        expect(member.body.code).toBe("ROLE_FORBIDDEN");
        expect(nonMember.status).toBe(403);
        expect(nonMember.body.code).toBe("TENANT_ACCESS_DENIED");
    });
});

describe("GET /api/v1/pharmacies/current/invitations", () => {
    it("lists only pending invitations for the current pharmacy", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const pending = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: uniqueEmail("listed"),
            invitedByUserId: owner.id,
        });

        await insertInvitation({
            pharmacyId: pharmacy.id,
            email: uniqueEmail("revoked"),
            invitedByUserId: owner.id,
            status: "REVOKED",
            revokedAt: new Date(),
        });

        const res = await listInvitations(owner.token, pharmacy.id);

        expect(res.status).toBe(200);
        expect(res.body.data.invitations).toHaveLength(1);
        expect(res.body.data.invitations[0].id).toBe(pending.invitation.id);
        expect(res.body.data.invitations[0].tokenHash).toBeUndefined();
    });

    it("lazily marks expired invitations and hides them", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const expired = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: uniqueEmail("lazy.expired"),
            invitedByUserId: owner.id,
            expiresAt: new Date(Date.now() - 60_000),
        });

        const res = await listInvitations(owner.token, pharmacy.id);

        expect(res.status).toBe(200);
        expect(res.body.data.invitations).toHaveLength(0);

        const [row] = await db
            .select()
            .from(pharmacyInvitations)
            .where(eq(pharmacyInvitations.id, expired.invitation.id));

        expect(row.status).toBe("EXPIRED");
    });

    it("requires an admin role", async () => {
        const owner = await createUser();
        const pharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(pharmacist.id, pharmacy.id, "PHARMACIST");

        const res = await listInvitations(pharmacist.token, pharmacy.id);

        expect(res.status).toBe(403);
        expect(res.body.code).toBe("ROLE_FORBIDDEN");
    });
});

describe("DELETE /api/v1/pharmacies/current/invitations/:id", () => {
    it("revokes a pending invitation, records the timestamp, and audits it", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const pending = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: uniqueEmail("revoke.me"),
            invitedByUserId: owner.id,
        });

        const res = await revokeInvitation(
            owner.token,
            pharmacy.id,
            pending.invitation.id
        );

        expect(res.status).toBe(200);
        expect(res.body.data.invitation.status).toBe("REVOKED");
        expect(res.body.data.invitation.revokedAt).toBeDefined();
        expect(res.body.data.invitation.revokedByUserId).toBe(owner.id);

        const [row] = await db
            .select()
            .from(pharmacyInvitations)
            .where(eq(pharmacyInvitations.id, pending.invitation.id));

        expect(row.status).toBe("REVOKED");
        expect(row.revokedAt).toBeInstanceOf(Date);
        expect(row.revokedByUserId).toBe(owner.id);

        const audits = await auditsFor(
            "pharmacy.invitation.revoked",
            pending.invitation.id
        );

        expect(audits).toHaveLength(1);
        expect(audits[0].actorUserId).toBe(owner.id);
    });

    it("returns 409 when the invitation is no longer pending", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const pending = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: uniqueEmail("revoke.twice"),
            invitedByUserId: owner.id,
        });

        expect(
            (
                await revokeInvitation(
                    owner.token,
                    pharmacy.id,
                    pending.invitation.id
                )
            ).status
        ).toBe(200);

        const second = await revokeInvitation(
            owner.token,
            pharmacy.id,
            pending.invitation.id
        );

        expect(second.status).toBe(409);
        expect(second.body.code).toBe("INVITATION_NOT_PENDING");
    });

    it("marks an expired invitation EXPIRED instead of revoking it", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const expired = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: uniqueEmail("revoke.expired"),
            invitedByUserId: owner.id,
            expiresAt: new Date(Date.now() - 60_000),
        });

        const res = await revokeInvitation(
            owner.token,
            pharmacy.id,
            expired.invitation.id
        );

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("INVITATION_EXPIRED");

        const [row] = await db
            .select()
            .from(pharmacyInvitations)
            .where(eq(pharmacyInvitations.id, expired.invitation.id));

        expect(row.status).toBe("EXPIRED");
    });

    it("lets an ADMIN revoke lower-role invitations but not ADMIN invitations", async () => {
        const owner = await createUser();
        const admin = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(admin.id, pharmacy.id, "ADMIN");

        const pharmacistInvite = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: uniqueEmail("admin.revoke.pharmacist"),
            invitedByUserId: owner.id,
            role: "PHARMACIST",
        });
        const adminInvite = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: uniqueEmail("admin.revoke.admin"),
            invitedByUserId: owner.id,
            role: "ADMIN",
        });

        const lower = await revokeInvitation(
            admin.token,
            pharmacy.id,
            pharmacistInvite.invitation.id
        );
        const higher = await revokeInvitation(
            admin.token,
            pharmacy.id,
            adminInvite.invitation.id
        );

        expect(lower.status).toBe(200);
        expect(higher.status).toBe(403);
        expect(higher.body.code).toBe("ROLE_FORBIDDEN");
    });
});

describe("POST /api/v1/invitations/accept", () => {
    it("accepts a pending invitation and creates an ACTIVE membership", async () => {
        const owner = await createUser();
        const invitee = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const pending = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: invitee.email,
            invitedByUserId: owner.id,
            role: "PHARMACIST",
        });

        const res = await acceptInvitation(invitee.token, {
            token: pending.token,
        });

        expect(res.status).toBe(200);
        expect(res.body.data.membership.role).toBe("PHARMACIST");
        expect(res.body.data.membership.status).toBe("ACTIVE");
        expect(res.body.data.membership.userId).toBe(invitee.id);
        expect(res.body.data.pharmacy.id).toBe(pharmacy.id);
        expect(res.body.data.invitation.status).toBe("ACCEPTED");
        expect(res.body.data.invitation.acceptedByUserId).toBe(invitee.id);
        expect(JSON.stringify(res.body)).not.toContain(pending.token);

        const [row] = await db
            .select()
            .from(pharmacyInvitations)
            .where(eq(pharmacyInvitations.id, pending.invitation.id));

        expect(row.status).toBe("ACCEPTED");
        expect(row.acceptedAt).toBeInstanceOf(Date);
        expect(row.acceptedByUserId).toBe(invitee.id);

        const [membership] = await db
            .select()
            .from(pharmacyMemberships)
            .where(
                and(
                    eq(pharmacyMemberships.userId, invitee.id),
                    eq(pharmacyMemberships.pharmacyId, pharmacy.id)
                )
            );

        expect(membership.status).toBe("ACTIVE");
        expect(membership.role).toBe("PHARMACIST");

        const audits = await auditsFor(
            "pharmacy.invitation.accepted",
            pending.invitation.id
        );

        expect(audits).toHaveLength(1);
        expect(audits[0].actorUserId).toBe(invitee.id);
        expect(audits[0].pharmacyId).toBe(pharmacy.id);
    });

    it("requires a verified email", async () => {
        const owner = await createUser();
        const invitee = await createUser({ isEmailVerified: false });
        const { pharmacy } = await createActivePharmacy(owner.id);
        const pending = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: invitee.email,
            invitedByUserId: owner.id,
        });

        const res = await acceptInvitation(invitee.token, {
            token: pending.token,
        });

        expect(res.status).toBe(403);
        expect(res.body.code).toBe("EMAIL_NOT_VERIFIED");
    });

    it("rejects a token whose invitation belongs to another email", async () => {
        const owner = await createUser();
        const invitee = await createUser();
        const other = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const pending = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: other.email,
            invitedByUserId: owner.id,
        });

        const res = await acceptInvitation(invitee.token, {
            token: pending.token,
        });

        expect(res.status).toBe(403);
        expect(res.body.code).toBe("INVITATION_EMAIL_MISMATCH");
    });

    it("returns 404 for an unknown token", async () => {
        const invitee = await createUser();

        const res = await acceptInvitation(invitee.token, {
            token: newRawToken(),
        });

        expect(res.status).toBe(404);
        expect(res.body.code).toBe("INVITATION_NOT_FOUND");
    });

    it("returns a specific conflict for revoked, expired, and accepted invitations", async () => {
        const owner = await createUser();
        const invitee = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        const revoked = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: invitee.email,
            invitedByUserId: owner.id,
            status: "REVOKED",
            revokedAt: new Date(),
        });
        const expired = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: invitee.email,
            invitedByUserId: owner.id,
            expiresAt: new Date(Date.now() - 60_000),
        });
        const accepted = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: invitee.email,
            invitedByUserId: owner.id,
            status: "ACCEPTED",
            acceptedAt: new Date(),
        });

        const revokedRes = await acceptInvitation(invitee.token, {
            token: revoked.token,
        });
        const expiredRes = await acceptInvitation(invitee.token, {
            token: expired.token,
        });
        const acceptedRes = await acceptInvitation(invitee.token, {
            token: accepted.token,
        });

        expect(revokedRes.status).toBe(409);
        expect(revokedRes.body.code).toBe("INVITATION_REVOKED");
        expect(expiredRes.status).toBe(409);
        expect(expiredRes.body.code).toBe("INVITATION_EXPIRED");
        expect(acceptedRes.status).toBe(409);
        expect(acceptedRes.body.code).toBe("INVITATION_ALREADY_ACCEPTED");

        const [expiredRow] = await db
            .select()
            .from(pharmacyInvitations)
            .where(eq(pharmacyInvitations.id, expired.invitation.id));

        expect(expiredRow.status).toBe("EXPIRED");
    });

    it("rejects an invitee who already has a membership", async () => {
        const owner = await createUser();
        const invitee = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(invitee.id, pharmacy.id, "PHARMACIST", "SUSPENDED");

        const pending = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: invitee.email,
            invitedByUserId: owner.id,
        });

        const res = await acceptInvitation(invitee.token, {
            token: pending.token,
        });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("USER_ALREADY_MEMBER");
    });

    it("rejects an invitation for an inactive pharmacy", async () => {
        const owner = await createUser();
        const invitee = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id, {
            status: "SUSPENDED",
        });
        const pending = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: invitee.email,
            invitedByUserId: owner.id,
        });

        const res = await acceptInvitation(invitee.token, {
            token: pending.token,
        });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("PHARMACY_NOT_ACTIVE");
    });

    it("allows only one concurrent accept", async () => {
        const owner = await createUser();
        const invitee = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const pending = await insertInvitation({
            pharmacyId: pharmacy.id,
            email: invitee.email,
            invitedByUserId: owner.id,
        });

        const [first, second] = await Promise.all([
            acceptInvitation(invitee.token, { token: pending.token }),
            acceptInvitation(invitee.token, { token: pending.token }),
        ]);

        expect([first.status, second.status].sort((a, b) => a - b)).toEqual([
            200, 409,
        ]);

        const conflict = [first, second].find((res) => res.status === 409);
        expect(conflict?.body.code).toBe("INVITATION_ALREADY_ACCEPTED");

        const memberships = await db
            .select()
            .from(pharmacyMemberships)
            .where(
                and(
                    eq(pharmacyMemberships.userId, invitee.id),
                    eq(pharmacyMemberships.pharmacyId, pharmacy.id)
                )
            );

        expect(memberships).toHaveLength(1);
    });

    it("rejects unknown body fields", async () => {
        const invitee = await createUser();

        const res = await acceptInvitation(invitee.token, {
            token: newRawToken(),
            role: "ADMIN",
        });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe("VALIDATION_ERROR");
    });
});

describe("pharmacy_invitations schema guards", () => {
    it("rejects an OWNER role at the database level", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await expect(
            db.insert(pharmacyInvitations).values({
                pharmacyId: pharmacy.id,
                email: uniqueEmail("db.owner.guard"),
                role: "OWNER",
                tokenHash: hashInvitationToken(newRawToken()),
                status: "PENDING",
                invitedByUserId: owner.id,
                expiresAt: new Date(Date.now() + 60_000),
            })
        ).rejects.toThrow();
    });

    it("rejects an uppercase email at the database level", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await expect(
            db.insert(pharmacyInvitations).values({
                pharmacyId: pharmacy.id,
                email: "UPPER.CASE@EXAMPLE.COM",
                role: "PHARMACIST",
                tokenHash: hashInvitationToken(newRawToken()),
                status: "PENDING",
                invitedByUserId: owner.id,
                expiresAt: new Date(Date.now() + 60_000),
            })
        ).rejects.toThrow();
    });
});

describe("invitation rate limits", () => {
    it("blocks the eleventh invitation for the same user in an hour", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        env.RATE_LIMIT_ENABLED = true;

        try {
            for (let index = 0; index < 10; index += 1) {
                const res = await createInvitation(owner.token, pharmacy.id, {
                    email: uniqueEmail(`user.limit.${index}`),
                    role: "PHARMACIST",
                });

                expect(res.status).toBe(201);
            }

            const blocked = await createInvitation(owner.token, pharmacy.id, {
                email: uniqueEmail("user.limit.overflow"),
                role: "PHARMACIST",
            });

            expect(blocked.status).toBe(429);
            expect(blocked.body.code).toBe("RATE_LIMITED");
            expect(blocked.headers["retry-after"]).toBeDefined();
        } finally {
            env.RATE_LIMIT_ENABLED = false;
        }
    });

    it("blocks the thirty-first invitation for the same pharmacy across users", async () => {
        const owner = await createUser();
        const adminB = await createUser();
        const adminC = await createUser();
        const adminD = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(adminB.id, pharmacy.id, "ADMIN");
        await addMembership(adminC.id, pharmacy.id, "ADMIN");
        await addMembership(adminD.id, pharmacy.id, "ADMIN");

        env.RATE_LIMIT_ENABLED = true;

        try {
            const createdIds: string[] = [];

            for (const [index, user] of [owner, adminB, adminC].entries()) {
                for (let attempt = 0; attempt < 10; attempt += 1) {
                    const res = await createInvitation(
                        user.token,
                        pharmacy.id,
                        {
                            email: uniqueEmail(
                                `pharmacy.limit.${index}.${attempt}`
                            ),
                            role: "PHARMACIST",
                        }
                    );

                    expect(res.status).toBe(201);
                    createdIds.push(res.body.data.invitation.id as string);
                }

                if (index < 2) {
                    for (const id of createdIds) {
                        const revoked = await revokeInvitation(
                            owner.token,
                            pharmacy.id,
                            id
                        );

                        expect(revoked.status).toBe(200);
                    }
                    createdIds.length = 0;
                }
            }

            const blocked = await createInvitation(adminD.token, pharmacy.id, {
                email: uniqueEmail("pharmacy.limit.overflow"),
                role: "PHARMACIST",
            });

            expect(blocked.status).toBe(429);
            expect(blocked.body.code).toBe("RATE_LIMITED");
        } finally {
            env.RATE_LIMIT_ENABLED = false;
        }
    });

    it("blocks the eleventh accept attempt for the same user in an hour", async () => {
        const invitee = await createUser();

        env.RATE_LIMIT_ENABLED = true;

        try {
            for (let index = 0; index < 10; index += 1) {
                const res = await acceptInvitation(invitee.token, {
                    token: newRawToken(),
                });

                expect(res.status).toBe(404);
            }

            const blocked = await acceptInvitation(invitee.token, {
                token: newRawToken(),
            });

            expect(blocked.status).toBe(429);
            expect(blocked.body.code).toBe("RATE_LIMITED");
        } finally {
            env.RATE_LIMIT_ENABLED = false;
        }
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
