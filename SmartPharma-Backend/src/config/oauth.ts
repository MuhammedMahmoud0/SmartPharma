import { OAuth2Client } from "google-auth-library";
import { ServiceUnavailableError } from "../errors/custom.error";
import { env } from "./env";

let client: OAuth2Client | null = null;

export function getGoogleOAuthClient(): OAuth2Client {
    if (!env.GOOGLE_CLIENT_ID) {
        throw new ServiceUnavailableError(
            "Google sign-in is not configured",
            "GOOGLE_NOT_CONFIGURED"
        );
    }

    if (!client) {
        client = new OAuth2Client(env.GOOGLE_CLIENT_ID);
    }

    return client;
}
