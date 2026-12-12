import "dotenv/config";
import { z } from "zod";

const DEV_ACCESS_TOKEN_SECRET =
    "dev-only-access-token-secret-do-not-use-in-production";
const DEV_OTP_HMAC_SECRET = "dev-only-otp-hmac-secret-do-not-use-in-production";
const DEV_CORS_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

const isProduction = process.env.NODE_ENV === "production";

const booleanString = (defaultValue: boolean) =>
    z
        .enum(["true", "false"] as const)
        .default(defaultValue ? "true" : "false")
        .transform((value) => value === "true");

const optionalNonEmptyString = z.preprocess(
    (value) =>
        typeof value === "string" && value.trim() === "" ? undefined : value,
    z.string().min(1).optional()
);

const envSchema = z
    .object({
        PORT: z.coerce.number().default(4000),
        NODE_ENV: z
            .enum(["development", "production", "test"])
            .default("development"),
        DATABASE_URL: z.string().startsWith("postgresql://"),
        ACCESS_TOKEN_SECRET: z.string().min(32),
        ACCESS_TOKEN_TTL: z
            .string()
            .regex(
                /^\d+[smhd]$/,
                "ACCESS_TOKEN_TTL must look like 15m, 1h or 7d"
            )
            .default("15m"),
        JWT_ISSUER: z.string().min(1).default("smartpharma-api"),
        JWT_AUDIENCE: z.string().min(1).default("smartpharma-client"),
        REFRESH_TOKEN_TTL_DAYS: z.coerce
            .number()
            .int()
            .min(1)
            .max(365)
            .default(7),
        REFRESH_COOKIE_NAME: z.string().min(1).default("sp_refresh"),
        COOKIE_SECURE: booleanString(isProduction),
        COOKIE_DOMAIN: z
            .string()
            .trim()
            .optional()
            .transform((value) => (value ? value : undefined)),
        COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
        REQUIRE_EMAIL_VERIFICATION: booleanString(false),
        MAIL_DRIVER: z.enum(["console", "smtp"]).default("console"),
        MAIL_FROM: z
            .string()
            .min(1)
            .default("SmartPharma <no-reply@smartpharma.local>"),
        SMTP_HOST: optionalNonEmptyString,
        SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
        SMTP_USER: optionalNonEmptyString,
        SMTP_PASSWORD: optionalNonEmptyString,
        OTP_HMAC_SECRET: z.string().min(32),
        OTP_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(10),
        OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
        OTP_RESEND_SECONDS: z.coerce
            .number()
            .int()
            .min(10)
            .max(3600)
            .default(60),
        APP_URL: z.url().default("http://localhost:3000"),
        GOOGLE_CLIENT_ID: optionalNonEmptyString,
        INVITATION_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
        RATE_LIMIT_ENABLED: booleanString(true),
        RATE_LIMIT_BLOCK_SECONDS: z.coerce
            .number()
            .int()
            .min(10)
            .max(86400)
            .default(3600),
        REDIS_URL: z.preprocess(
            (value) =>
                typeof value === "string" && value.trim() === ""
                    ? undefined
                    : value,
            z
                .string()
                .regex(
                    /^rediss?:\/\//,
                    "REDIS_URL must start with redis:// or rediss://"
                )
                .optional()
        ),
        CORS_ORIGINS: z
            .string()
            .optional()
            .transform((value) => {
                const origins = (value ?? "")
                    .split(",")
                    .map((origin) => origin.trim())
                    .filter((origin) => origin.length > 0);

                if (origins.length > 0) {
                    return origins;
                }

                return isProduction ? [] : DEV_CORS_ORIGINS;
            }),
        TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    })
    .superRefine((data, ctx) => {
        if (data.NODE_ENV === "production" && data.MAIL_DRIVER === "console") {
            ctx.addIssue({
                code: "custom",
                path: ["MAIL_DRIVER"],
                message: "MAIL_DRIVER=console is not allowed in production",
            });
        }

        if (data.MAIL_DRIVER === "smtp" && !data.SMTP_HOST) {
            ctx.addIssue({
                code: "custom",
                path: ["SMTP_HOST"],
                message: "SMTP_HOST is required when MAIL_DRIVER=smtp",
            });
        }

        if (
            data.NODE_ENV === "production" &&
            data.RATE_LIMIT_ENABLED &&
            !data.REDIS_URL
        ) {
            ctx.addIssue({
                code: "custom",
                path: ["REDIS_URL"],
                message:
                    "REDIS_URL is required in production when rate limiting is enabled",
            });
        }

        if (data.NODE_ENV === "production" && data.CORS_ORIGINS.length === 0) {
            ctx.addIssue({
                code: "custom",
                path: ["CORS_ORIGINS"],
                message:
                    "CORS_ORIGINS must list at least one origin in production",
            });
        }
    });

const input: Record<string, unknown> = { ...process.env };
if (!isProduction && !input.ACCESS_TOKEN_SECRET) {
    input.ACCESS_TOKEN_SECRET = DEV_ACCESS_TOKEN_SECRET;
}
if (!isProduction && !input.OTP_HMAC_SECRET) {
    input.OTP_HMAC_SECRET = DEV_OTP_HMAC_SECRET;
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

export const usingDevOtpHmacSecret =
    !isProduction && env.OTP_HMAC_SECRET === DEV_OTP_HMAC_SECRET;

if (usingDevOtpHmacSecret && env.NODE_ENV === "development") {
    console.warn(
        "⚠️  Using the development OTP HMAC secret. Set OTP_HMAC_SECRET in .env before deploying."
    );
}
