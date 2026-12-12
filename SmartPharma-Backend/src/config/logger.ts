import pino from "pino";
import { env } from "./env";

const isDev = env.NODE_ENV === "development";
const isTest = env.NODE_ENV === "test";

export const redactPaths = [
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
    "req.body.token",
    "*.token",
];

const options: pino.LoggerOptions = {
    redact: {
        paths: redactPaths,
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
