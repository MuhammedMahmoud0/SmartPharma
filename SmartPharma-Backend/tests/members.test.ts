import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { and, eq, inArray, or } from "drizzle-orm";
import app from "../src/app";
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

type TestRole = "OWNER" | "ADMIN" | "PHARMACIST" | "INVENTORY_MANAGER";

function uniqueSuffix(): string {
    return `${Date.now().toString(36)}${Math.random()
        .toString(36)
        .slice(2, 8)}`;
}

function uniqueEmail(prefix = "member"): string {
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

async function createUser(options: { isEmailVerified?: boolean } = {}) {
    const [user] = await db
        .insert(users)
        .values({
            firstName: "Test",
            lastName: "Member",
            email: uniqueEmail(),
            passwordHash: null,
            phone: null,
            isEmailVerified: options.isEmailVerified ?? true,
            isActive: true,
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

async function createPharmacyWithTwoOwners() {
    const ownerA = await createUser();
    const ownerB = await createUser();
    const { pharmacy, membership: membershipA } = await createActivePharmacy(
        ownerA.id
    );
    const membershipB = await addMembership(ownerB.id, pharmacy.id, "OWNER");

    return { ownerA, ownerB, pharmacy, membershipA, membershipB };
}

async function insertInvitation(options: {
    pharmacyId: string;
    email: string;
    invitedByUserId: string;
    role?: TestRole;
    token?: string;
    expiresAt?: Date;
}) {
    const token = options.token ?? newRawToken();
    const [invitation] = await db
        .insert(pharmacyInvitations)
        .values({
            pharmacyId: options.pharmacyId,
            email: options.email.toLowerCase(),
            role: options.role ?? "PHARMACIST",
            tokenHash: hashInvitationToken(token),
            status: "PENDING",
            invitedByUserId: options.invitedByUserId,
            expiresAt:
                options.expiresAt ??
                new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
        })
        .returning();

    return { invitation, token };
}

function listMembers(token: string, pharmacyId: string) {
    return request(app)
        .get("/api/v1/pharmacies/current/members")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId);
}

function changeRole(
    token: string,
    pharmacyId: string,
    membershipId: string,
    role: string
) {
    return request(app)
        .patch(`/api/v1/pharmacies/current/members/${membershipId}/role`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId)
        .send({ role });
}

function suspendMember(
    token: string,
    pharmacyId: string,
    membershipId: string
) {
    return request(app)
        .post(`/api/v1/pharmacies/current/members/${membershipId}/suspend`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId);
}

function reactivateMember(
    token: string,
    pharmacyId: string,
    membershipId: string
) {
    return request(app)
        .post(`/api/v1/pharmacies/current/members/${membershipId}/reactivate`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId);
}

function removeMember(token: string, pharmacyId: string, membershipId: string) {
    return request(app)
        .delete(`/api/v1/pharmacies/current/members/${membershipId}`)
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId);
}

function leavePharmacy(token: string, pharmacyId: string) {
    return request(app)
        .post("/api/v1/pharmacies/current/members/leave")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId);
}

function getCurrentPharmacy(token: string, pharmacyId: string) {
    return request(app)
        .get("/api/v1/pharmacies/current")
        .set("Authorization", `Bearer ${token}`)
        .set("X-Pharmacy-Id", pharmacyId);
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

async function membershipFor(userId: string, pharmacyId: string) {
    const [membership] = await db
        .select()
        .from(pharmacyMemberships)
        .where(
            and(
                eq(pharmacyMemberships.userId, userId),
                eq(pharmacyMemberships.pharmacyId, pharmacyId)
            )
        )
        .limit(1);

    return membership;
}

async function setupInviterScenario() {
    const owner = await createUser();
    const admin = await createUser();
    const inviteeA = await createUser();
    const inviteeB = await createUser();
    const { pharmacy } = await createActivePharmacy(owner.id);
    const adminMembership = await addMembership(admin.id, pharmacy.id, "ADMIN");
    const adminInvite = await insertInvitation({
        pharmacyId: pharmacy.id,
        email: inviteeA.email,
        invitedByUserId: admin.id,
        role: "PHARMACIST",
    });
    const ownerInvite = await insertInvitation({
        pharmacyId: pharmacy.id,
        email: inviteeB.email,
        invitedByUserId: owner.id,
        role: "PHARMACIST",
    });

    return {
        owner,
        admin,
        inviteeA,
        inviteeB,
        pharmacy,
        adminMembership,
        adminInvite,
        ownerInvite,
    };
}

async function assertInviterLostAccess(
    scenario: Awaited<ReturnType<typeof setupInviterScenario>>,
    expected: {
        revokedByUserId: string | null;
        actorUserId: string | null;
    }
) {
    const [adminInvitation] = await db
        .select()
        .from(pharmacyInvitations)
        .where(eq(pharmacyInvitations.id, scenario.adminInvite.invitation.id));

    expect(adminInvitation.status).toBe("REVOKED");
    expect(adminInvitation.revokedAt).toBeInstanceOf(Date);
    expect(adminInvitation.revokedByUserId).toBe(expected.revokedByUserId);

    const [ownerInvitation] = await db
        .select()
        .from(pharmacyInvitations)
        .where(eq(pharmacyInvitations.id, scenario.ownerInvite.invitation.id));

    expect(ownerInvitation.status).toBe("PENDING");
    expect(ownerInvitation.revokedByUserId).toBeNull();

    const audits = await auditsFor(
        "pharmacy.invitation.revoked",
        scenario.adminInvite.invitation.id
    );

    expect(audits).toHaveLength(1);
    expect(audits[0].actorUserId).toBe(expected.actorUserId);
    expect(audits[0].metadata?.actorUserId).toBe(expected.actorUserId);
    expect(audits[0].metadata?.reason).toBe("inviter_lost_access");
    expect(audits[0].metadata?.inviterUserId).toBe(scenario.admin.id);

    const revokedAccept = await acceptInvitation(scenario.inviteeA.token, {
        token: scenario.adminInvite.token,
    });

    expect(revokedAccept.status).toBe(409);
    expect(revokedAccept.body.code).toBe("INVITATION_REVOKED");

    const validAccept = await acceptInvitation(scenario.inviteeB.token, {
        token: scenario.ownerInvite.token,
    });

    expect(validAccept.status).toBe(200);
    expect(validAccept.body.data.membership.status).toBe("ACTIVE");
}

beforeEach(() => {
    sendMailMock.mockReset();
    sendMailMock.mockResolvedValue(undefined);
});

describe("GET /api/v1/pharmacies/current/members", () => {
    it("lists members with user details for OWNER and ADMIN", async () => {
        const owner = await createUser();
        const admin = await createUser();
        const pharmacist = await createUser();
        const suspended = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(admin.id, pharmacy.id, "ADMIN");
        await addMembership(pharmacist.id, pharmacy.id, "PHARMACIST");
        await addMembership(
            suspended.id,
            pharmacy.id,
            "PHARMACIST",
            "SUSPENDED"
        );

        const ownerList = await listMembers(owner.token, pharmacy.id);
        const adminList = await listMembers(admin.token, pharmacy.id);

        expect(ownerList.status).toBe(200);
        expect(adminList.status).toBe(200);
        expect(ownerList.body.data.members).toHaveLength(4);

        const adminRow = ownerList.body.data.members.find(
            (member: { userId: string }) => member.userId === admin.id
        );

        expect(adminRow).toMatchObject({
            userId: admin.id,
            firstName: admin.firstName,
            lastName: admin.lastName,
            email: admin.email,
            role: "ADMIN",
            status: "ACTIVE",
        });

        const suspendedRow = ownerList.body.data.members.find(
            (member: { userId: string }) => member.userId === suspended.id
        );

        expect(suspendedRow.status).toBe("SUSPENDED");
    });

    it("forbids pharmacists and outsiders", async () => {
        const owner = await createUser();
        const pharmacist = await createUser();
        const outsider = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(pharmacist.id, pharmacy.id, "PHARMACIST");

        const member = await listMembers(pharmacist.token, pharmacy.id);
        const nonMember = await listMembers(outsider.token, pharmacy.id);

        expect(member.status).toBe(403);
        expect(member.body.code).toBe("ROLE_FORBIDDEN");
        expect(nonMember.status).toBe(403);
        expect(nonMember.body.code).toBe("TENANT_ACCESS_DENIED");
    });

    it("does not leak members from another pharmacy", async () => {
        const ownerA = await createUser();
        const ownerB = await createUser();
        const { pharmacy: pharmacyA } = await createActivePharmacy(ownerA.id);
        const { pharmacy: pharmacyB } = await createActivePharmacy(ownerB.id);

        const listA = await listMembers(ownerA.token, pharmacyA.id);
        const listB = await listMembers(ownerB.token, pharmacyB.id);

        expect(listA.body.data.members).toHaveLength(1);
        expect(listA.body.data.members[0].userId).toBe(ownerA.id);
        expect(listB.body.data.members).toHaveLength(1);
        expect(listB.body.data.members[0].userId).toBe(ownerB.id);
    });
});

describe("PATCH /api/v1/pharmacies/current/members/:id/role", () => {
    it("lets an OWNER demote an ADMIN and promote a PHARMACIST", async () => {
        const owner = await createUser();
        const admin = await createUser();
        const pharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        const adminMembership = await addMembership(
            admin.id,
            pharmacy.id,
            "ADMIN"
        );
        const pharmacistMembership = await addMembership(
            pharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );

        const demoted = await changeRole(
            owner.token,
            pharmacy.id,
            adminMembership.id,
            "PHARMACIST"
        );
        const promoted = await changeRole(
            owner.token,
            pharmacy.id,
            pharmacistMembership.id,
            "ADMIN"
        );

        expect(demoted.status).toBe(200);
        expect(demoted.body.data.member.role).toBe("PHARMACIST");
        expect(promoted.status).toBe(200);
        expect(promoted.body.data.member.role).toBe("ADMIN");

        expect((await membershipFor(admin.id, pharmacy.id)).role).toBe(
            "PHARMACIST"
        );
        expect((await membershipFor(pharmacist.id, pharmacy.id)).role).toBe(
            "ADMIN"
        );

        const audits = await auditsFor(
            "membership.role_changed",
            adminMembership.id
        );

        expect(audits).toHaveLength(1);
        expect(audits[0].actorUserId).toBe(owner.id);
        expect(audits[0].metadata).toMatchObject({
            targetUserId: admin.id,
            targetEmail: admin.email,
            previousRole: "ADMIN",
            newRole: "PHARMACIST",
        });
    });

    it("lets an ADMIN manage lower roles but not ADMIN or OWNER", async () => {
        const owner = await createUser();
        const admin = await createUser();
        const pharmacist = await createUser();
        const otherAdmin = await createUser();
        const { pharmacy, membership: ownerMembership } =
            await createActivePharmacy(owner.id);

        await addMembership(admin.id, pharmacy.id, "ADMIN");
        const pharmacistMembership = await addMembership(
            pharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );
        const otherAdminMembership = await addMembership(
            otherAdmin.id,
            pharmacy.id,
            "ADMIN"
        );

        const lower = await changeRole(
            admin.token,
            pharmacy.id,
            pharmacistMembership.id,
            "INVENTORY_MANAGER"
        );
        const peer = await changeRole(
            admin.token,
            pharmacy.id,
            otherAdminMembership.id,
            "PHARMACIST"
        );
        const escalate = await changeRole(
            admin.token,
            pharmacy.id,
            pharmacistMembership.id,
            "ADMIN"
        );
        const ownerTarget = await changeRole(
            admin.token,
            pharmacy.id,
            ownerMembership.id,
            "PHARMACIST"
        );

        expect(lower.status).toBe(200);
        expect(peer.status).toBe(403);
        expect(peer.body.code).toBe("ROLE_FORBIDDEN");
        expect(escalate.status).toBe(403);
        expect(escalate.body.code).toBe("ROLE_FORBIDDEN");
        expect(ownerTarget.status).toBe(403);
        expect(ownerTarget.body.code).toBe("ROLE_FORBIDDEN");
    });

    it("rejects the OWNER role and unknown fields at validation", async () => {
        const owner = await createUser();
        const pharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const membership = await addMembership(
            pharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );

        const ownerRole = await changeRole(
            owner.token,
            pharmacy.id,
            membership.id,
            "OWNER"
        );

        expect(ownerRole.status).toBe(400);
        expect(ownerRole.body.code).toBe("VALIDATION_ERROR");

        const unknownField = await request(app)
            .patch(`/api/v1/pharmacies/current/members/${membership.id}/role`)
            .set("Authorization", `Bearer ${owner.token}`)
            .set("X-Pharmacy-Id", pharmacy.id)
            .send({ role: "ADMIN", pharmacyId: pharmacy.id });

        expect(unknownField.status).toBe(400);
        expect(unknownField.body.code).toBe("VALIDATION_ERROR");
    });

    it("treats a same-role change as a 200 no-op without revoking invitations", async () => {
        const scenario = await setupInviterScenario();

        const res = await changeRole(
            scenario.owner.token,
            scenario.pharmacy.id,
            scenario.adminMembership.id,
            "ADMIN"
        );

        expect(res.status).toBe(200);
        expect(res.body.data.member.role).toBe("ADMIN");

        const [invitation] = await db
            .select()
            .from(pharmacyInvitations)
            .where(
                eq(pharmacyInvitations.id, scenario.adminInvite.invitation.id)
            );

        expect(invitation.status).toBe("PENDING");
        expect(
            await auditsFor(
                "membership.role_changed",
                scenario.adminMembership.id
            )
        ).toHaveLength(0);
        expect(
            await auditsFor(
                "pharmacy.invitation.revoked",
                scenario.adminInvite.invitation.id
            )
        ).toHaveLength(0);
    });

    it("returns 404 for a member from another pharmacy", async () => {
        const ownerA = await createUser();
        const ownerB = await createUser();
        const memberB = await createUser();
        const { pharmacy: pharmacyA } = await createActivePharmacy(ownerA.id);
        const { pharmacy: pharmacyB } = await createActivePharmacy(ownerB.id);
        const membershipB = await addMembership(
            memberB.id,
            pharmacyB.id,
            "PHARMACIST"
        );

        const res = await changeRole(
            ownerA.token,
            pharmacyA.id,
            membershipB.id,
            "ADMIN"
        );

        expect(res.status).toBe(404);
        expect(res.body.code).toBe("MEMBER_NOT_FOUND");
    });
});

describe("POST /api/v1/pharmacies/current/members/:id/suspend", () => {
    it("suspends and reactivates a member with audits", async () => {
        const owner = await createUser();
        const pharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const membership = await addMembership(
            pharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );

        const suspended = await suspendMember(
            owner.token,
            pharmacy.id,
            membership.id
        );

        expect(suspended.status).toBe(200);
        expect(suspended.body.data.member.status).toBe("SUSPENDED");
        expect((await membershipFor(pharmacist.id, pharmacy.id)).status).toBe(
            "SUSPENDED"
        );

        const suspendAudits = await auditsFor(
            "membership.suspended",
            membership.id
        );

        expect(suspendAudits).toHaveLength(1);
        expect(suspendAudits[0].metadata?.targetUserId).toBe(pharmacist.id);

        const reactivated = await reactivateMember(
            owner.token,
            pharmacy.id,
            membership.id
        );

        expect(reactivated.status).toBe(200);
        expect(reactivated.body.data.member.status).toBe("ACTIVE");
        expect((await membershipFor(pharmacist.id, pharmacy.id)).status).toBe(
            "ACTIVE"
        );
        expect(
            await auditsFor("membership.reactivated", membership.id)
        ).toHaveLength(1);
    });

    it("enforces role rules and state transitions", async () => {
        const owner = await createUser();
        const admin = await createUser();
        const otherAdmin = await createUser();
        const pharmacist = await createUser();
        const activePharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(admin.id, pharmacy.id, "ADMIN");
        const otherAdminMembership = await addMembership(
            otherAdmin.id,
            pharmacy.id,
            "ADMIN"
        );
        const pharmacistMembership = await addMembership(
            pharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );
        const activePharmacistMembership = await addMembership(
            activePharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );

        const peer = await suspendMember(
            admin.token,
            pharmacy.id,
            otherAdminMembership.id
        );
        const lower = await suspendMember(
            admin.token,
            pharmacy.id,
            pharmacistMembership.id
        );
        const twice = await suspendMember(
            admin.token,
            pharmacy.id,
            pharmacistMembership.id
        );
        const reactivateActive = await reactivateMember(
            admin.token,
            pharmacy.id,
            activePharmacistMembership.id
        );

        expect(peer.status).toBe(403);
        expect(peer.body.code).toBe("ROLE_FORBIDDEN");
        expect(lower.status).toBe(200);
        expect(twice.status).toBe(409);
        expect(twice.body.code).toBe("MEMBERSHIP_ALREADY_SUSPENDED");
        expect(reactivateActive.status).toBe(409);
        expect(reactivateActive.body.code).toBe("MEMBERSHIP_NOT_SUSPENDED");
    });

    it("returns 404 for a cross-pharmacy member id", async () => {
        const ownerA = await createUser();
        const ownerB = await createUser();
        const memberB = await createUser();
        const { pharmacy: pharmacyA } = await createActivePharmacy(ownerA.id);
        const { pharmacy: pharmacyB } = await createActivePharmacy(ownerB.id);
        const membershipB = await addMembership(
            memberB.id,
            pharmacyB.id,
            "PHARMACIST"
        );

        const res = await suspendMember(
            ownerA.token,
            pharmacyA.id,
            membershipB.id
        );

        expect(res.status).toBe(404);
        expect(res.body.code).toBe("MEMBER_NOT_FOUND");
    });
});

describe("DELETE /api/v1/pharmacies/current/members/:id", () => {
    it("removes a member, deletes the row, and keeps the audit row", async () => {
        const owner = await createUser();
        const pharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const membership = await addMembership(
            pharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );

        const res = await removeMember(owner.token, pharmacy.id, membership.id);

        expect(res.status).toBe(204);
        expect(await membershipFor(pharmacist.id, pharmacy.id)).toBeUndefined();

        const list = await listMembers(owner.token, pharmacy.id);
        expect(
            list.body.data.members.some(
                (member: { userId: string }) => member.userId === pharmacist.id
            )
        ).toBe(false);

        const audits = await auditsFor("membership.removed", membership.id);

        expect(audits).toHaveLength(1);
        expect(audits[0].actorUserId).toBe(owner.id);
        expect(audits[0].pharmacyId).toBe(pharmacy.id);
        expect(audits[0].metadata).toMatchObject({
            actorUserId: owner.id,
            targetUserId: pharmacist.id,
            targetEmail: pharmacist.email,
            role: "PHARMACIST",
            status: "ACTIVE",
        });
    });

    it("lets an ADMIN remove lower roles but not ADMIN", async () => {
        const owner = await createUser();
        const admin = await createUser();
        const otherAdmin = await createUser();
        const pharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        await addMembership(admin.id, pharmacy.id, "ADMIN");
        const otherAdminMembership = await addMembership(
            otherAdmin.id,
            pharmacy.id,
            "ADMIN"
        );
        const pharmacistMembership = await addMembership(
            pharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );

        const lower = await removeMember(
            admin.token,
            pharmacy.id,
            pharmacistMembership.id
        );
        const peer = await removeMember(
            admin.token,
            pharmacy.id,
            otherAdminMembership.id
        );

        expect(lower.status).toBe(204);
        expect(peer.status).toBe(403);
        expect(peer.body.code).toBe("ROLE_FORBIDDEN");
    });

    it("returns 404 for a cross-pharmacy member id", async () => {
        const ownerA = await createUser();
        const ownerB = await createUser();
        const memberB = await createUser();
        const { pharmacy: pharmacyA } = await createActivePharmacy(ownerA.id);
        const { pharmacy: pharmacyB } = await createActivePharmacy(ownerB.id);
        const membershipB = await addMembership(
            memberB.id,
            pharmacyB.id,
            "PHARMACIST"
        );

        const res = await removeMember(
            ownerA.token,
            pharmacyA.id,
            membershipB.id
        );

        expect(res.status).toBe(404);
        expect(res.body.code).toBe("MEMBER_NOT_FOUND");
    });

    it("lets a removed member be invited again and rejoin", async () => {
        const owner = await createUser();
        const pharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const membership = await addMembership(
            pharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );

        expect(
            (await removeMember(owner.token, pharmacy.id, membership.id)).status
        ).toBe(204);

        const invitation = await createInvitation(owner.token, pharmacy.id, {
            email: pharmacist.email,
            role: "PHARMACIST",
        });

        expect(invitation.status).toBe(201);

        const accepted = await acceptInvitation(pharmacist.token, {
            token: latestMailToken(),
        });

        expect(accepted.status).toBe(200);
        expect(accepted.body.data.membership.status).toBe("ACTIVE");
        expect((await membershipFor(pharmacist.id, pharmacy.id)).status).toBe(
            "ACTIVE"
        );

        const current = await getCurrentPharmacy(pharmacist.token, pharmacy.id);

        expect(current.status).toBe(200);
    });

    it("keeps the audit row and both ids after the target and actor users are deleted", async () => {
        const owner = await createUser();
        const pharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const membership = await addMembership(
            pharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );

        expect(
            (await removeMember(owner.token, pharmacy.id, membership.id)).status
        ).toBe(204);

        await db
            .delete(users)
            .where(inArray(users.id, [pharmacist.id, owner.id]));

        const audits = await auditsFor("membership.removed", membership.id);

        expect(audits).toHaveLength(1);
        expect(audits[0].actorUserId).toBeNull();
        expect(audits[0].pharmacyId).toBe(pharmacy.id);
        expect(audits[0].metadata?.actorUserId).toBe(owner.id);
        expect(audits[0].metadata?.targetUserId).toBe(pharmacist.id);
        expect(audits[0].metadata?.targetEmail).toBe(pharmacist.email);
    });
});

describe("POST /api/v1/pharmacies/current/members/leave", () => {
    it("lets a non-owner member leave and keeps the audit row", async () => {
        const owner = await createUser();
        const pharmacist = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const membership = await addMembership(
            pharmacist.id,
            pharmacy.id,
            "PHARMACIST"
        );

        const res = await leavePharmacy(pharmacist.token, pharmacy.id);

        expect(res.status).toBe(204);
        expect(await membershipFor(pharmacist.id, pharmacy.id)).toBeUndefined();

        const audits = await auditsFor("membership.left", membership.id);

        expect(audits).toHaveLength(1);
        expect(audits[0].actorUserId).toBe(pharmacist.id);
        expect(audits[0].metadata).toMatchObject({
            actorUserId: pharmacist.id,
            targetUserId: pharmacist.id,
            targetEmail: pharmacist.email,
            role: "PHARMACIST",
            status: "ACTIVE",
        });
    });

    it("lets an owner leave when another active owner exists", async () => {
        const { ownerA, ownerB, pharmacy } =
            await createPharmacyWithTwoOwners();

        expect((await leavePharmacy(ownerA.token, pharmacy.id)).status).toBe(
            204
        );
        expect(await membershipFor(ownerA.id, pharmacy.id)).toBeUndefined();
        expect((await membershipFor(ownerB.id, pharmacy.id)).role).toBe(
            "OWNER"
        );
    });
});

describe("last-owner protection", () => {
    it("blocks the last owner from leaving", async () => {
        const owner = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);

        const res = await leavePharmacy(owner.token, pharmacy.id);

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("LAST_OWNER_PROTECTED");
        expect((await membershipFor(owner.id, pharmacy.id)).status).toBe(
            "ACTIVE"
        );
    });

    it("blocks the last owner from demoting themselves", async () => {
        const owner = await createUser();
        const { pharmacy, membership } = await createActivePharmacy(owner.id);

        const res = await changeRole(
            owner.token,
            pharmacy.id,
            membership.id,
            "ADMIN"
        );

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("LAST_OWNER_PROTECTED");
        expect((await membershipFor(owner.id, pharmacy.id)).role).toBe("OWNER");
    });

    it("blocks the last owner from suspending themselves", async () => {
        const owner = await createUser();
        const { pharmacy, membership } = await createActivePharmacy(owner.id);

        const res = await suspendMember(
            owner.token,
            pharmacy.id,
            membership.id
        );

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("LAST_OWNER_PROTECTED");
        expect((await membershipFor(owner.id, pharmacy.id)).status).toBe(
            "ACTIVE"
        );
    });

    it("blocks the last owner from removing themselves", async () => {
        const owner = await createUser();
        const { pharmacy, membership } = await createActivePharmacy(owner.id);

        const res = await removeMember(owner.token, pharmacy.id, membership.id);

        expect(res.status).toBe(409);
        expect(res.body.code).toBe("LAST_OWNER_PROTECTED");
        expect((await membershipFor(owner.id, pharmacy.id)).role).toBe("OWNER");
    });

    it("allows demoting a second owner, then blocks the last owner", async () => {
        const { ownerA, ownerB, pharmacy, membershipA, membershipB } =
            await createPharmacyWithTwoOwners();

        const demoted = await changeRole(
            ownerA.token,
            pharmacy.id,
            membershipB.id,
            "ADMIN"
        );

        expect(demoted.status).toBe(200);
        expect((await membershipFor(ownerB.id, pharmacy.id)).role).toBe(
            "ADMIN"
        );

        const last = await changeRole(
            ownerA.token,
            pharmacy.id,
            membershipA.id,
            "ADMIN"
        );

        expect(last.status).toBe(409);
        expect(last.body.code).toBe("LAST_OWNER_PROTECTED");
    });

    it("allows suspending a second owner, then blocks the last owner from leaving", async () => {
        const { ownerA, ownerB, pharmacy, membershipB } =
            await createPharmacyWithTwoOwners();

        const suspended = await suspendMember(
            ownerA.token,
            pharmacy.id,
            membershipB.id
        );

        expect(suspended.status).toBe(200);
        expect((await membershipFor(ownerB.id, pharmacy.id)).status).toBe(
            "SUSPENDED"
        );

        const last = await leavePharmacy(ownerA.token, pharmacy.id);

        expect(last.status).toBe(409);
        expect(last.body.code).toBe("LAST_OWNER_PROTECTED");
    });

    it("allows removing a second owner, then blocks the last owner from leaving", async () => {
        const { ownerA, ownerB, pharmacy, membershipB } =
            await createPharmacyWithTwoOwners();

        const removed = await removeMember(
            ownerA.token,
            pharmacy.id,
            membershipB.id
        );

        expect(removed.status).toBe(204);
        expect(await membershipFor(ownerB.id, pharmacy.id)).toBeUndefined();

        const last = await leavePharmacy(ownerA.token, pharmacy.id);

        expect(last.status).toBe(409);
        expect(last.body.code).toBe("LAST_OWNER_PROTECTED");
    });
});

describe("tenant enforcement after membership changes", () => {
    it("returns 403 MEMBERSHIP_NOT_ACTIVE for a suspended member with a still-valid token", async () => {
        const owner = await createUser();
        const member = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const membership = await addMembership(
            member.id,
            pharmacy.id,
            "PHARMACIST"
        );

        expect(
            (await suspendMember(owner.token, pharmacy.id, membership.id))
                .status
        ).toBe(200);

        const res = await getCurrentPharmacy(member.token, pharmacy.id);

        expect(res.status).toBe(403);
        expect(res.body.code).toBe("MEMBERSHIP_NOT_ACTIVE");
    });

    it("returns 403 TENANT_ACCESS_DENIED for a removed member with a still-valid token", async () => {
        const owner = await createUser();
        const member = await createUser();
        const { pharmacy } = await createActivePharmacy(owner.id);
        const membership = await addMembership(
            member.id,
            pharmacy.id,
            "PHARMACIST"
        );

        expect(
            (await removeMember(owner.token, pharmacy.id, membership.id)).status
        ).toBe(204);

        const res = await getCurrentPharmacy(member.token, pharmacy.id);

        expect(res.status).toBe(403);
        expect(res.body.code).toBe("TENANT_ACCESS_DENIED");
    });
});

describe("Decision 13 — inviter lost access", () => {
    it("revokes pending invitations when the inviter is removed", async () => {
        const scenario = await setupInviterScenario();
        const otherPharmacyOwnerB = await createUser();
        const { pharmacy: otherPharmacy } = await createActivePharmacy(
            otherPharmacyOwnerB.id
        );

        await addMembership(scenario.admin.id, otherPharmacy.id, "ADMIN");
        const otherPharmacyInvite = await insertInvitation({
            pharmacyId: otherPharmacy.id,
            email: uniqueEmail("other.pharmacy.invitee"),
            invitedByUserId: scenario.admin.id,
        });

        const removed = await removeMember(
            scenario.owner.token,
            scenario.pharmacy.id,
            scenario.adminMembership.id
        );

        expect(removed.status).toBe(204);

        await assertInviterLostAccess(scenario, {
            revokedByUserId: scenario.owner.id,
            actorUserId: scenario.owner.id,
        });

        const [otherInvitation] = await db
            .select()
            .from(pharmacyInvitations)
            .where(
                eq(pharmacyInvitations.id, otherPharmacyInvite.invitation.id)
            );

        expect(otherInvitation.status).toBe("PENDING");
    });

    it("revokes pending invitations when the inviter is suspended", async () => {
        const scenario = await setupInviterScenario();

        const suspended = await suspendMember(
            scenario.owner.token,
            scenario.pharmacy.id,
            scenario.adminMembership.id
        );

        expect(suspended.status).toBe(200);

        await assertInviterLostAccess(scenario, {
            revokedByUserId: scenario.owner.id,
            actorUserId: scenario.owner.id,
        });
    });

    it("revokes pending invitations when the inviter leaves", async () => {
        const scenario = await setupInviterScenario();

        const left = await leavePharmacy(
            scenario.admin.token,
            scenario.pharmacy.id
        );

        expect(left.status).toBe(204);

        await assertInviterLostAccess(scenario, {
            revokedByUserId: null,
            actorUserId: scenario.admin.id,
        });
    });

    it("revokes pending invitations when the inviter is demoted below invite capability", async () => {
        const scenario = await setupInviterScenario();

        const demoted = await changeRole(
            scenario.owner.token,
            scenario.pharmacy.id,
            scenario.adminMembership.id,
            "PHARMACIST"
        );

        expect(demoted.status).toBe(200);

        await assertInviterLostAccess(scenario, {
            revokedByUserId: scenario.owner.id,
            actorUserId: scenario.owner.id,
        });

        const invite = await createInvitation(
            scenario.admin.token,
            scenario.pharmacy.id,
            {
                email: uniqueEmail("demoted.invite"),
                role: "PHARMACIST",
            }
        );

        expect(invite.status).toBe(403);
        expect(invite.body.code).toBe("ROLE_FORBIDDEN");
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
