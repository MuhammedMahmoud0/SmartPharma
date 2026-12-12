import pino from "pino";
import { describe, expect, it } from "vitest";
import { redactPaths } from "../src/config/logger";

describe("logger token redaction", () => {
    it("redacts request body tokens and nested token fields", () => {
        const lines: string[] = [];
        const testLogger = pino(
            {
                redact: {
                    paths: redactPaths,
                    censor: "[REDACTED]",
                },
            },
            {
                write(line: string) {
                    lines.push(line);
                },
            }
        );

        const token = "inv_super_secret_invitation_token_value";

        testLogger.info(
            {
                req: { body: { token } },
                payload: { token },
                headers: { token },
                note: "token is not a secret here",
            },
            "redaction test"
        );

        const output = lines.join("\n");

        expect(output).not.toContain(token);
        expect(output.match(/\[REDACTED\]/g)?.length).toBeGreaterThanOrEqual(3);
        expect(output).toContain("token is not a secret here");
    });
});
