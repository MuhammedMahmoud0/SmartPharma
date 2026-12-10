import pino from "pino";
import { env } from "./env";

const isDev = env.NODE_ENV === "development";
const isTest = env.NODE_ENV === "test";

const options: pino.LoggerOptions = {
    redact: {
        // paths: [
        //     "req.headers.authorization",
        //     "req.headers.cookie",
        //     "res.headers['set-cookie']",
        //     "*.password",
        //     "*.currentPassword",
        //     "*.newPassword",
        //     "*.code",
        //     "*.refreshToken",
        //     "*.accessToken",
        // ],
        paths: [
            "req.headers.authorization",
            "req.headers.cookie",
            "res.headers['set-cookie']",
            "password",
            "refreshToken",
            "accessToken",
            "*.password",
            "*.currentPassword",
            "*.newPassword",
            "*.refreshToken",
            "*.accessToken",
            "req.body.code",
        ],
        censor: "[REDACTED]",
    },
    ...(isDev
        ? {
              transport: {
                  target: "pino-pretty",
                  options: { colorize: true },
              },
          }
        : isTest
          ? { level: "silent" }
          : {}),
};

export const logger = pino(options);
