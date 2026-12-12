import { createHash, randomBytes } from "node:crypto";

const TOKEN_PREFIX = "inv_";
const TOKEN_BYTES = 32;

/**
 * Opaque invitation token. Only the SHA-256 hash is persisted; the raw token
 * exists in memory long enough to be placed in the invitation email.
 */
export function generateInvitationToken(): string {
    return `${TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString("base64url")}`;
}

export function hashInvitationToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}
