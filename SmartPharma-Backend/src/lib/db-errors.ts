/**
 * Finds the PostgreSQL driver error, including errors wrapped by Drizzle
 * transactions (`DrizzleQueryError.cause`).
 */
function findPostgresError(
    error: unknown,
    depth = 0
): Record<string, unknown> | undefined {
    if (typeof error !== "object" || error === null || depth > 5) {
        return undefined;
    }

    const record = error as Record<string, unknown>;

    if (record.code === "23505") {
        return record;
    }

    if ("cause" in record) {
        return findPostgresError(record.cause, depth + 1);
    }

    return undefined;
}

/**
 * PostgreSQL unique-violation (23505). Drizzle may wrap the driver error in a
 * transaction, so inspect the cause chain as well as the top-level error.
 */
export function isUniqueViolation(error: unknown): boolean {
    return findPostgresError(error) !== undefined;
}

/**
 * Returns the constraint name for a PostgreSQL unique violation. pg exposes
 * `constraint` on the driver error; the message/detail fallback covers wrapped
 * errors from drivers or proxies that drop the field.
 */
export function getUniqueViolationConstraint(
    error: unknown
): string | undefined {
    const driverError = findPostgresError(error);

    if (!driverError) {
        return undefined;
    }

    if (typeof driverError.constraint === "string") {
        return driverError.constraint;
    }

    const haystack = [driverError.detail, driverError.message]
        .filter((value): value is string => typeof value === "string")
        .join(" ");

    for (const constraint of [
        "pharmacies_license_number_unique",
        "pharmacies_slug_unique",
    ]) {
        if (haystack.includes(constraint)) {
            return constraint;
        }
    }

    return undefined;
}
