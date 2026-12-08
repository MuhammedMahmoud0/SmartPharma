import { describe, expect, it } from "vitest";
import {
    generateRefreshToken,
    hashRefreshToken,
} from "../src/lib/refresh-token";

describe("refresh tokens", () => {
    it("generates unique opaque tokens with the rt_ prefix", () => {
        const first = generateRefreshToken();
        const second = generateRefreshToken();

        expect(first).toMatch(/^rt_[A-Za-z0-9_-]+$/);
        expect(first).not.toBe(second);
    });

    it("hashes deterministically to a 64-character hex digest", () => {
        const token = generateRefreshToken();
        const digest = hashRefreshToken(token);

        expect(digest).toBe(hashRefreshToken(token));
        expect(digest).toMatch(/^[0-9a-f]{64}$/);
        expect(digest).not.toBe(hashRefreshToken(generateRefreshToken()));
    });
});
