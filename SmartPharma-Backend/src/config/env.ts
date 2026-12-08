import "dotenv/config";
import { z } from "zod";

const DEV_ACCESS_TOKEN_SECRET =
    "dev-only-access-token-secret-do-not-use-in-production";

const isProduction = process.env.NODE_ENV === "production";

const booleanString = (defaultValue: boolean) =>
    z
        .enum(["true", "false"] as const)
        .default(defaultValue ? "true" : "false")
        .transform((value) => value === "true");

const envSchema = z.object({
    PORT: z.coerce.number().default(4000),
    NODE_ENV: z
        .enum(["development", "production", "test"])
        .default("development"),
    DATABASE_URL: z.string().startsWith("postgresql://"),
    ACCESS_TOKEN_SECRET: z.string().min(32),
    ACCESS_TOKEN_TTL: z
        .string()
        .regex(/^\d+[smhd]$/, "ACCESS_TOKEN_TTL must look like 15m, 1h or 7d")
        .default("15m"),
    JWT_ISSUER: z.string().min(1).default("smartpharma-api"),
    JWT_AUDIENCE: z.string().min(1).default("smartpharma-client"),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(7),
    REFRESH_COOKIE_NAME: z.string().min(1).default("sp_refresh"),
    COOKIE_SECURE: booleanString(isProduction),
    COOKIE_DOMAIN: z
        .string()
        .trim()
        .optional()
        .transform((value) => (value ? value : undefined)),
    COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
    REQUIRE_EMAIL_VERIFICATION: booleanString(false),
});

const input: Record<string, unknown> = { ...process.env };
if (!isProduction && !input.ACCESS_TOKEN_SECRET) {
    input.ACCESS_TOKEN_SECRET = DEV_ACCESS_TOKEN_SECRET;
}

const parsed = envSchema.safeParse(input);

if (!parsed.success) {
    const errorTree = z.treeifyError(parsed.error).properties;
    console.error("❌ Invalid environment variables:", errorTree);
    process.exit(1);
}

export const env = parsed.data;

export const usingDevAccessTokenSecret =
    !isProduction && env.ACCESS_TOKEN_SECRET === DEV_ACCESS_TOKEN_SECRET;

if (usingDevAccessTokenSecret) {
    console.warn(
        "⚠️  Using the development access-token secret. Set ACCESS_TOKEN_SECRET in .env before deploying."
    );
}
