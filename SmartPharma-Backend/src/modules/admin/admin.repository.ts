import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../db";
import type { Transaction } from "../../db/types";
import { pharmacies, type NewPharmacy } from "../../db/schema";
import type { ListAdminPharmaciesInput } from "./admin.validation";

function buildWhere(input: ListAdminPharmaciesInput): SQL | undefined {
    const conditions: SQL[] = [];

    if (input.status) {
        conditions.push(eq(pharmacies.status, input.status));
    }

    if (input.q) {
        const pattern = `%${input.q}%`;
        const search = or(
            ilike(pharmacies.name, pattern),
            ilike(pharmacies.slug, pattern),
            ilike(pharmacies.licenseNumber, pattern)
        );

        if (search) {
            conditions.push(search);
        }
    }

    return conditions.length > 0 ? and(...conditions) : undefined;
}

export async function listAdminPharmaciesPage(input: ListAdminPharmaciesInput) {
    const where = buildWhere(input);
    const offset = (input.page - 1) * input.limit;

    const [rows, totalRows] = await Promise.all([
        db
            .select()
            .from(pharmacies)
            .where(where)
            .orderBy(desc(pharmacies.createdAt))
            .limit(input.limit)
            .offset(offset),
        db
            .select({ total: sql<number>`count(*)::int` })
            .from(pharmacies)
            .where(where),
    ]);

    return {
        pharmacies: rows,
        total: totalRows[0]?.total ?? 0,
    };
}

export async function updatePendingPharmacyInTx(
    tx: Transaction,
    pharmacyId: string,
    data: Partial<NewPharmacy>
) {
    const [pharmacy] = await tx
        .update(pharmacies)
        .set(data)
        .where(
            and(eq(pharmacies.id, pharmacyId), eq(pharmacies.status, "PENDING"))
        )
        .returning();

    return pharmacy;
}

export async function findPharmacyStatusInTx(
    tx: Transaction,
    pharmacyId: string
) {
    const [pharmacy] = await tx
        .select({
            id: pharmacies.id,
            status: pharmacies.status,
        })
        .from(pharmacies)
        .where(eq(pharmacies.id, pharmacyId))
        .limit(1);

    return pharmacy;
}
