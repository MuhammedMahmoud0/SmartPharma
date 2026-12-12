import { z } from "zod";

const httpsUrlSchema = z
    .url("logoUrl must be a valid URL")
    .max(2048)
    .refine((value) => new URL(value).protocol === "https:", {
        message: "logoUrl must use https",
    });

const emailSchema = z.preprocess(
    (value) => (typeof value === "string" ? value.trim().toLowerCase() : value),
    z.email().max(255)
);

const nameSchema = z.string().trim().min(2).max(255);
const descriptionSchema = z.string().trim().max(2000);
const phoneSchema = z.string().trim().min(7).max(20);
const addressSchema = z.string().trim().min(1).max(500);
const citySchema = z.string().trim().min(1).max(100);
const licenseNumberSchema = z.string().trim().min(1).max(100);

const emptyBody = z.object({}).strict().default({});
const emptyQuery = z.object({}).strict().default({});
const emptyParams = z.object({}).strict().default({});
const pharmacyIdParams = z.object({ id: z.uuid() }).strict();

export const createPharmacySchema = z.object({
    body: z
        .object({
            name: nameSchema,
            description: descriptionSchema.optional(),
            logoUrl: httpsUrlSchema.optional(),
            phone: phoneSchema,
            email: emailSchema.optional(),
            address: addressSchema,
            city: citySchema,
            licenseNumber: licenseNumberSchema,
        })
        .strict(),
    query: emptyQuery,
    params: emptyParams,
});

export const updatePharmacySchema = z.object({
    body: z
        .object({
            name: nameSchema.optional(),
            description: descriptionSchema.optional(),
            logoUrl: httpsUrlSchema.optional(),
            phone: phoneSchema.optional(),
            email: emailSchema.optional(),
            address: addressSchema.optional(),
            city: citySchema.optional(),
        })
        .strict()
        .refine((value) => Object.keys(value).length > 0, {
            message: "At least one field is required",
        }),
    query: emptyQuery,
    params: emptyParams,
});

export const minePharmaciesSchema = z.object({
    body: emptyBody,
    query: emptyQuery,
    params: emptyParams,
});

export const resubmitPharmacySchema = z.object({
    body: z
        .object({
            name: nameSchema.optional(),
            description: descriptionSchema.optional(),
            logoUrl: httpsUrlSchema.optional(),
            phone: phoneSchema.optional(),
            email: emailSchema.optional(),
            address: addressSchema.optional(),
            city: citySchema.optional(),
            licenseNumber: licenseNumberSchema.optional(),
        })
        .strict(),
    query: emptyQuery,
    params: pharmacyIdParams,
});

export type CreatePharmacyInput = z.infer<typeof createPharmacySchema>["body"];
export type UpdatePharmacyInput = z.infer<typeof updatePharmacySchema>["body"];
export type ResubmitPharmacyInput = z.infer<
    typeof resubmitPharmacySchema
>["body"];
