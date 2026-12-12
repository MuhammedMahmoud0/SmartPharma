import { randomBytes } from "node:crypto";

const MAX_SLUG_LENGTH = 255;
const MAX_BASE_LENGTH = 230;
const RANDOM_SUFFIX_LENGTH = 8;

export function buildBaseSlug(name: string): string {
    const normalized = name
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

    if (!normalized) {
        return `pharmacy-${randomBytes(RANDOM_SUFFIX_LENGTH / 2).toString(
            "hex"
        )}`;
    }

    return normalized.slice(0, MAX_BASE_LENGTH);
}

export function slugForAttempt(base: string, attempt: number): string {
    if (attempt <= 1) {
        return base.slice(0, MAX_SLUG_LENGTH);
    }

    const suffix = `-${attempt}`;
    return `${base.slice(0, MAX_SLUG_LENGTH - suffix.length)}${suffix}`;
}
