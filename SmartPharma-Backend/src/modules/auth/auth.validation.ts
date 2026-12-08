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

export const sessionParamsSchema = z.object({
    body: z.object({}).default({}),
    query: emptyQuery,
    params: z.object({
        id: z.uuid(),
    }),
});

export type RegisterInput = z.infer<typeof registerSchema>["body"];
export type LoginInput = z.infer<typeof loginSchema>["body"];
export type SessionParams = z.infer<typeof sessionParamsSchema>["params"];
