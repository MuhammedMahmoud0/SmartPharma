import { z } from "zod";
import { pharmacyStatusEnum } from "../../db/schema";

const emptyBody = z.object({}).strict().default({});
const emptyQuery = z.object({}).strict().default({});
const emptyParams = z.object({}).strict().default({});

const pharmacyIdParams = z.object({ id: z.uuid() }).strict();

export const listAdminPharmaciesSchema = z.object({
    body: emptyBody,
    query: z
        .object({
            status: z.enum(pharmacyStatusEnum.enumValues).optional(),
            q: z.string().trim().min(1).max(100).optional(),
            page: z.coerce.number().int().min(1).default(1),
            limit: z.coerce.number().int().min(1).max(100).default(20),
        })
        .strict(),
    params: emptyParams,
});

export const approvePharmacySchema = z.object({
    body: emptyBody,
    query: emptyQuery,
    params: pharmacyIdParams,
});

export const rejectPharmacySchema = z.object({
    body: z
        .object({
            reason: z
                .string()
                .trim()
                .min(5, "reason must be at least 5 characters")
                .max(500, "reason must be at most 500 characters"),
        })
        .strict(),
    query: emptyQuery,
    params: pharmacyIdParams,
});

export type ListAdminPharmaciesInput = z.infer<
    typeof listAdminPharmaciesSchema
>["query"];
export type PharmacyIdParams = z.infer<typeof approvePharmacySchema>["params"];
export type RejectPharmacyInput = z.infer<typeof rejectPharmacySchema>["body"];
