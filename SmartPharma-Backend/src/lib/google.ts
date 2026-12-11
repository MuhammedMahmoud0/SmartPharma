import type { TokenPayload } from "google-auth-library";
import { env } from "../config/env";
import { getGoogleOAuthClient } from "../config/oauth";
import {
    ServiceUnavailableError,
    UnauthorizedError,
} from "../errors/custom.error";

export interface GoogleProfile {
    providerAccountId: string;
    email: string;
    firstName: string;
    lastName: string;
    emailVerified: boolean;
}

const MAX_NAME_LENGTH = 100;

function firstNonEmpty(
    ...values: Array<string | undefined>
): string | undefined {
    for (const value of values) {
        const trimmed = value?.trim();
        if (trimmed) {
            return trimmed;
        }
    }

    return undefined;
}

function cleanName(value: string | undefined, fallback: string): string {
    return (firstNonEmpty(value) ?? fallback).slice(0, MAX_NAME_LENGTH);
}

function profileNames(
    payload: TokenPayload,
    email: string
): { firstName: string; lastName: string } {
    const emailLocalPart = email.split("@")[0] ?? "";
    const nameParts = (payload.name ?? "").trim().split(/\s+/).filter(Boolean);
    const fallbackLast = nameParts.slice(1).join(" ");

    return {
        firstName: cleanName(
            firstNonEmpty(
                payload.given_name,
                nameParts[0],
                emailLocalPart,
                "Google"
            ),
            "Google"
        ),
        lastName: cleanName(
            firstNonEmpty(payload.family_name, fallbackLast, "User"),
            "User"
        ),
    };
}

export async function verifyGoogleIdToken(
    idToken: string
): Promise<GoogleProfile> {
    const audience = env.GOOGLE_CLIENT_ID;

    if (!audience) {
        throw new ServiceUnavailableError(
            "Google sign-in is not configured",
            "GOOGLE_NOT_CONFIGURED"
        );
    }

    const client = getGoogleOAuthClient();

    let payload: TokenPayload | undefined;

    try {
        const ticket = await client.verifyIdToken({ idToken, audience });
        payload = ticket.getPayload();
    } catch {
        throw new UnauthorizedError(
            "Invalid Google token",
            "GOOGLE_TOKEN_INVALID"
        );
    }

    if (!payload?.sub || !payload.email) {
        throw new UnauthorizedError(
            "Invalid Google token",
            "GOOGLE_TOKEN_INVALID"
        );
    }

    const email = payload.email.trim().toLowerCase();
    const names = profileNames(payload, email);

    return {
        providerAccountId: payload.sub,
        email,
        firstName: names.firstName,
        lastName: names.lastName,
        emailVerified: payload.email_verified === true,
    };
}
