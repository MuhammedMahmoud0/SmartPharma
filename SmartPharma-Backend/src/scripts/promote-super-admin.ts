import { eq } from "drizzle-orm";
import { db, pool } from "../db";
import { users } from "../db/schema";
import { writeAuditLog } from "../lib/audit";

/**
 * Production/bootstrap helper. Promotes an existing user to SUPER_ADMIN.
 *
 * Usage:
 *   pnpm exec tsx src/scripts/promote-super-admin.ts super.admin@example.com
 */
async function main(): Promise<void> {
    const email = process.argv[2]?.trim().toLowerCase();

    if (!email) {
        console.error(
            "Usage: pnpm exec tsx src/scripts/promote-super-admin.ts <email>"
        );
        process.exitCode = 1;
        return;
    }

    const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

    if (!user) {
        console.error(`No user found with email ${email}`);
        process.exitCode = 1;
        return;
    }

    if (user.globalRole === "SUPER_ADMIN") {
        console.log(`${user.email} is already SUPER_ADMIN`);
        return;
    }

    await db.transaction(async (tx) => {
        await tx
            .update(users)
            .set({ globalRole: "SUPER_ADMIN" })
            .where(eq(users.id, user.id));

        await writeAuditLog(
            {
                action: "user.promoted.super_admin",
                entityType: "user",
                entityId: user.id,
                metadata: { email: user.email },
            },
            { tx }
        );
    });

    console.log(`Promoted ${user.email} to SUPER_ADMIN`);
}

main()
    .then(async () => {
        await pool.end();
    })
    .catch(async (error) => {
        console.error(error);
        await pool.end();
        process.exitCode = 1;
    });
