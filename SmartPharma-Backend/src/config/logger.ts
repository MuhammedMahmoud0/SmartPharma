import pino from "pino";
import { env } from "./env";

const isDev = env.NODE_ENV === "development";
const isTest = env.NODE_ENV === "test";

const options: pino.LoggerOptions = isDev
    ? { transport: { target: "pino-pretty", options: { colorize: true } } }
    : isTest
      ? { level: "silent" }
      : {};

export const logger = pino(options);
