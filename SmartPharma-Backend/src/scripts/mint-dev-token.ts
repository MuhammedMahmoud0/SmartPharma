import { eq } from "drizzle-orm";
import { env } from "../config/env";
import { db, pool } from "../db";
import { users } from "../db/schema";
import { signAccessToken } from "../lib/jwt";

/**
 * Development-only helper. Prints an access token for an existing user so
 * Phase 1 middleware can be exercised before the login endpoint exists.
 *
 * Usage:
 *   pnpm exec tsx src/scripts/mint-dev-token.ts owner.a@smartpharma.dev
 */
async function main(): Promise<void> {
    if (env.NODE_ENV === "production") {
        console.error("Refusing to mint development tokens in production.");
        process.exit(1);
    }

    const email = process.argv[2]?.trim().toLowerCase();

    if (!email) {
        console.error(
            "Usage: pnpm exec tsx src/scripts/mint-dev-token.ts <email>"
        );
        process.exit(1);
    }

    const [user] = await db
        .select({ id: users.id, email: users.email, isActive: users.isActive })
        .from(users)
        .where(eq(users.email, email))
        .limit(1);

    if (!user) {
        console.error(`No user found with email ${email}`);
        process.exit(1);
    }

    const token = signAccessToken(user.id);
    console.log(token);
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
