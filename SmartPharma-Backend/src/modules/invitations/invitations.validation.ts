import { z } from "zod";

const emailSchema = z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
    z.email().max(255)
);

const invitableRoleSchema = z.enum([
    "ADMIN",
    "PHARMACIST",
    "INVENTORY_MANAGER",
]);

const emptyBody = z.object({}).strict().default({});
const emptyQuery = z.object({}).strict().default({});
const emptyParams = z.object({}).strict().default({});

export const createInvitationSchema = z.object({
    body: z
        .object({
            email: emailSchema,
            role: invitableRoleSchema,
        })
        .strict(),
    query: emptyQuery,
    params: emptyParams,
});

export const listInvitationsSchema = z.object({
    body: emptyBody,
    query: emptyQuery,
    params: emptyParams,
});

export const revokeInvitationSchema = z.object({
    body: emptyBody,
    query: emptyQuery,
    params: z.object({ id: z.uuid() }).strict(),
});

export const acceptInvitationSchema = z.object({
    body: z
        .object({
            token: z.string().trim().min(1).max(200),
        })
        .strict(),
    query: emptyQuery,
    params: emptyParams,
});

export type CreateInvitationInput = z.infer<
    typeof createInvitationSchema
>["body"];
export type RevokeInvitationParams = z.infer<
    typeof revokeInvitationSchema
>["params"];
export type AcceptInvitationInput = z.infer<
    typeof acceptInvitationSchema
>["body"];
