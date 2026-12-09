import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { env } from "../config/env";

const OTP_LENGTH = 6;
const OTP_MODULO = 10 ** OTP_LENGTH;

export function generateOtp(): string {
    return randomInt(0, OTP_MODULO).toString().padStart(OTP_LENGTH, "0");
}

export function hashOtp(code: string): string {
    return createHmac("sha256", env.OTP_HMAC_SECRET).update(code).digest("hex");
}

export function otpMatches(code: string, expectedHash: string): boolean {
    const actual = Buffer.from(hashOtp(code), "hex");
    const expected = Buffer.from(expectedHash, "hex");

    if (actual.length !== expected.length) {
        return false;
    }

    return timingSafeEqual(actual, expected);
}

export function otpExpiresAt(from: Date = new Date()): Date {
    return new Date(from.getTime() + env.OTP_TTL_MINUTES * 60 * 1000);
}
