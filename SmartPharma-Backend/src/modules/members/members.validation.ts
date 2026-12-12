import { z } from "zod";

const emptyBody = z.object({}).strict().default({});
const emptyQuery = z.object({}).strict().default({});
const emptyParams = z.object({}).strict().default({});
const memberParams = z.object({ id: z.uuid() }).strict();

const assignableRoleSchema = z.enum([
    "ADMIN",
    "PHARMACIST",
    "INVENTORY_MANAGER",
]);

export const listMembersSchema = z.object({
    body: emptyBody,
    query: emptyQuery,
    params: emptyParams,
});

export const changeMemberRoleSchema = z.object({
    body: z
        .object({
            role: assignableRoleSchema,
        })
        .strict(),
    query: emptyQuery,
    params: memberParams,
});

export const memberActionSchema = z.object({
    body: emptyBody,
    query: emptyQuery,
    params: memberParams,
});

export const leavePharmacySchema = z.object({
    body: emptyBody,
    query: emptyQuery,
    params: emptyParams,
});

export type ChangeMemberRoleInput = z.infer<
    typeof changeMemberRoleSchema
>["body"];
