/**
 * PostgreSQL unique-violation (23505). Drizzle surfaces the driver error, so
 * this works for both `db` and transaction clients.
 */
export function isUniqueViolation(error: unknown): boolean {
    return (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "23505"
    );
}
