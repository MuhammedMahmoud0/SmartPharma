import { eq } from "drizzle-orm";
import { env } from "../config/env";
import { hashPassword } from "../lib/password";
import { db, pool } from "./index";
import { pharmacies, pharmacyMemberships, users } from "./schema";

const DEV_PASSWORD = "Dev123456!";

const ALPHA_ID = "11111111-1111-4111-8111-111111111111";
const BETA_ID = "22222222-2222-4222-8222-222222222222";
const GAMMA_ID = "33333333-3333-4333-8333-333333333333";

interface UserFixture {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    globalRole: "USER" | "SUPER_ADMIN";
    isEmailVerified: boolean;
    isActive: boolean;
}

const userFixtures: UserFixture[] = [
    {
        id: "00000000-0000-4000-8000-000000000001",
        firstName: "Sara",
        lastName: "Admin",
        email: "super.admin@smartpharma.dev",
        phone: "+10000000001",
        globalRole: "SUPER_ADMIN",
        isEmailVerified: true,
        isActive: true,
    },
    {
        id: "00000000-0000-4000-8000-000000000002",
        firstName: "Omar",
        lastName: "Owner",
        email: "owner.a@smartpharma.dev",
        phone: "+10000000002",
        globalRole: "USER",
        isEmailVerified: true,
        isActive: true,
    },
    {
        id: "00000000-0000-4000-8000-000000000003",
        firstName: "Ada",
        lastName: "Admin",
        email: "admin.a@smartpharma.dev",
        phone: "+10000000003",
        globalRole: "USER",
        isEmailVerified: true,
        isActive: true,
    },
    {
        id: "00000000-0000-4000-8000-000000000004",
        firstName: "Paul",
        lastName: "Pharmacist",
        email: "pharmacist.a@smartpharma.dev",
        phone: "+10000000004",
        globalRole: "USER",
        isEmailVerified: true,
        isActive: true,
    },
    {
        id: "00000000-0000-4000-8000-000000000005",
        firstName: "Ines",
        lastName: "Inventory",
        email: "inventory.a@smartpharma.dev",
        phone: "+10000000005",
        globalRole: "USER",
        isEmailVerified: true,
        isActive: true,
    },
    {
        id: "00000000-0000-4000-8000-000000000006",
        firstName: "Bilal",
        lastName: "Owner",
        email: "owner.b@smartpharma.dev",
        phone: "+10000000006",
        globalRole: "USER",
        isEmailVerified: true,
        isActive: true,
    },
    {
        id: "00000000-0000-4000-8000-000000000007",
        firstName: "Pam",
        lastName: "Pending",
        email: "pending.owner@smartpharma.dev",
        phone: "+10000000007",
        globalRole: "USER",
        isEmailVerified: true,
        isActive: true,
    },
    {
        id: "00000000-0000-4000-8000-000000000008",
        firstName: "Ivan",
        lastName: "Inactive",
        email: "inactive.user@smartpharma.dev",
        phone: "+10000000008",
        globalRole: "USER",
        isEmailVerified: true,
        isActive: false,
    },
    {
        id: "00000000-0000-4000-8000-000000000009",
        firstName: "Uma",
        lastName: "Unverified",
        email: "unverified.user@smartpharma.dev",
        phone: "+10000000009",
        globalRole: "USER",
        isEmailVerified: false,
        isActive: true,
    },
];

async function seedUser(
    fixture: UserFixture,
    passwordHash: string
): Promise<string> {
    const existing = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, fixture.email))
        .limit(1);

    if (existing[0]) {
        return existing[0].id;
    }

    await db
        .insert(users)
        .values({
            ...fixture,
            passwordHash,
        })
        .onConflictDoNothing();

    const [created] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, fixture.email))
        .limit(1);

    if (!created) {
        throw new Error(`Could not seed user ${fixture.email}`);
    }

    return created.id;
}

async function main(): Promise<void> {
    if (env.NODE_ENV === "production") {
        console.error("Refusing to seed development fixtures in production.");
        process.exit(1);
    }

    const passwordHash = await hashPassword(DEV_PASSWORD);

    const userIds = new Map<string, string>();
    for (const fixture of userFixtures) {
        userIds.set(fixture.email, await seedUser(fixture, passwordHash));
    }

    await db
        .insert(pharmacies)
        .values([
            {
                id: ALPHA_ID,
                name: "Alpha Pharmacy",
                slug: "alpha-pharmacy",
                description: "Active fixture pharmacy A",
                phone: "+20000000001",
                email: "alpha@smartpharma.dev",
                address: "1 Alpha Street",
                city: "Cairo",
                licenseNumber: "LIC-ALPHA-001",
                status: "ACTIVE",
            },
            {
                id: BETA_ID,
                name: "Beta Pharmacy",
                slug: "beta-pharmacy",
                description: "Active fixture pharmacy B",
                phone: "+20000000002",
                email: "beta@smartpharma.dev",
                address: "2 Beta Street",
                city: "Alexandria",
                licenseNumber: "LIC-BETA-001",
                status: "ACTIVE",
            },
            {
                id: GAMMA_ID,
                name: "Gamma Pharmacy",
                slug: "gamma-pharmacy",
                description: "Pending fixture pharmacy",
                phone: "+20000000003",
                email: "gamma@smartpharma.dev",
                address: "3 Gamma Street",
                city: "Giza",
                licenseNumber: "LIC-GAMMA-001",
                status: "PENDING",
            },
        ])
        .onConflictDoNothing();

    const memberships = [
        {
            userId: userIds.get("owner.a@smartpharma.dev")!,
            pharmacyId: ALPHA_ID,
            role: "OWNER" as const,
            status: "ACTIVE" as const,
        },
        {
            userId: userIds.get("admin.a@smartpharma.dev")!,
            pharmacyId: ALPHA_ID,
            role: "ADMIN" as const,
            status: "ACTIVE" as const,
        },
        {
            userId: userIds.get("pharmacist.a@smartpharma.dev")!,
            pharmacyId: ALPHA_ID,
            role: "PHARMACIST" as const,
            status: "ACTIVE" as const,
        },
        {
            userId: userIds.get("inventory.a@smartpharma.dev")!,
            pharmacyId: ALPHA_ID,
            role: "INVENTORY_MANAGER" as const,
            status: "ACTIVE" as const,
        },
        {
            userId: userIds.get("inactive.user@smartpharma.dev")!,
            pharmacyId: ALPHA_ID,
            role: "PHARMACIST" as const,
            status: "ACTIVE" as const,
        },
        {
            userId: userIds.get("owner.b@smartpharma.dev")!,
            pharmacyId: BETA_ID,
            role: "OWNER" as const,
            status: "ACTIVE" as const,
        },
        {
            userId: userIds.get("pharmacist.a@smartpharma.dev")!,
            pharmacyId: BETA_ID,
            role: "PHARMACIST" as const,
            status: "SUSPENDED" as const,
        },
        {
            userId: userIds.get("pending.owner@smartpharma.dev")!,
            pharmacyId: GAMMA_ID,
            role: "OWNER" as const,
            status: "ACTIVE" as const,
        },
    ];

    for (const membership of memberships) {
        await db
            .insert(pharmacyMemberships)
            .values(membership)
            .onConflictDoNothing();
    }

    console.log("✅ Development fixtures ready");
    console.log(`   Password for every fixture user: ${DEV_PASSWORD}`);
    console.log("");
    console.log("   Users:");
    for (const fixture of userFixtures) {
        console.log(
            `   - ${fixture.email.padEnd(34)} ${fixture.globalRole}${
                fixture.isActive ? "" : " (inactive)"
            }`
        );
    }
    console.log("");
    console.log("   Pharmacies:");
    console.log(`   - Alpha  (ACTIVE)  ${ALPHA_ID}`);
    console.log(`   - Beta   (ACTIVE)  ${BETA_ID}`);
    console.log(`   - Gamma  (PENDING) ${GAMMA_ID}`);
    console.log("");
    console.log("   Membership notes:");
    console.log("   - owner.a is OWNER of Alpha only");
    console.log("   - pharmacist.a is SUSPENDED in Beta");
    console.log("   - pending.owner is OWNER of the PENDING Gamma");
}

main()
    .then(async () => {
        await pool.end();
    })
    .catch(async (error) => {
        console.error(error);
        await pool.end();
        process.exit(1);
    });
