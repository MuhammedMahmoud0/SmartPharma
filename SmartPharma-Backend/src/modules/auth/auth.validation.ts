import { z } from "zod";

const emailSchema = z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
    z.email().max(255)
);

const passwordSchema = z
    .string()
    .min(10, "Password must be at least 10 characters")
    .refine(
        (value) => Buffer.byteLength(value, "utf8") <= 72,
        "Password must be at most 72 bytes"
    );

const otpCodeSchema = z
    .string()
    .regex(/^\d{6}$/, "Code must be exactly 6 digits");

export const registerSchema = z.object({
    body: z.object({
        firstName: z.string().trim().min(1).max(100),
        lastName: z.string().trim().min(1).max(100),
        email: emailSchema,
        password: passwordSchema,
        phone: z.string().trim().min(7).max(20).optional(),
    }),
    query: z.object({}).default({}),
    params: z.object({}).default({}),
});

export const loginSchema = z.object({
    body: z.object({
        email: emailSchema,
        password: z.string().min(1).max(72),
    }),
    query: z.object({}).default({}),
    params: z.object({}).default({}),
});

const emptyQuery = z.object({}).default({});
const emptyParams = z.object({}).default({});

export const refreshSchema = z.object({
    body: z
        .object({
            refreshToken: z.string().min(1).optional(),
        })
        .default({}),
    query: emptyQuery,
    params: emptyParams,
});

export const logoutSchema = refreshSchema;

export const googleSignInSchema = z.object({
    body: z.object({
        idToken: z
            .string()
            .trim()
            .min(1, "Google ID token is required")
            .max(4096, "Google ID token is too long"),
    }),
    query: emptyQuery,
    params: emptyParams,
});

export const sessionParamsSchema = z.object({
    body: z.object({}).default({}),
    query: emptyQuery,
    params: z.object({
        id: z.uuid(),
    }),
});

export const verifyEmailSchema = z.object({
    body: z.object({
        email: emailSchema,
        code: otpCodeSchema,
    }),
    query: emptyQuery,
    params: emptyParams,
});

export const resendEmailSchema = z.object({
    body: z.object({
        email: emailSchema,
    }),
    query: emptyQuery,
    params: emptyParams,
});

export const forgotPasswordSchema = resendEmailSchema;

export const resetPasswordSchema = z.object({
    body: z.object({
        email: emailSchema,
        code: otpCodeSchema,
        password: passwordSchema,
    }),
    query: emptyQuery,
    params: emptyParams,
});

export const changePasswordSchema = z.object({
    body: z.object({
        currentPassword: z.string().min(1).max(72),
        newPassword: passwordSchema,
    }),
    query: emptyQuery,
    params: emptyParams,
});

export type RegisterInput = z.infer<typeof registerSchema>["body"];
export type LoginInput = z.infer<typeof loginSchema>["body"];
export type SessionParams = z.infer<typeof sessionParamsSchema>["params"];
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>["body"];
export type ResendEmailInput = z.infer<typeof resendEmailSchema>["body"];
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>["body"];
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>["body"];
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>["body"];
export type GoogleSignInInput = z.infer<typeof googleSignInSchema>["body"];
