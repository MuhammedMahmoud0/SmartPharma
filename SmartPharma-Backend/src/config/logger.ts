import pino from "pino";
import { env } from "./env";

const isDev = env.NODE_ENV === "development";

const options: pino.LoggerOptions = isDev
    ? { transport: { target: "pino-pretty", options: { colorize: true } } }
    : {};

export const logger = pino(options);
