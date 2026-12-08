import { createHash, randomBytes } from "node:crypto";

const TOKEN_PREFIX = "rt_";
const TOKEN_BYTES = 48;

/**
 * Opaque refresh token. Only the SHA-256 hash is persisted, so a database
 * leak does not expose usable tokens.
 */
export function generateRefreshToken(): string {
    return `${TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString("base64url")}`;
}

export function hashRefreshToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}
