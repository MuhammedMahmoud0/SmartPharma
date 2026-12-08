import pinoHttp, { Options } from "pino-http";
import { logger } from "./logger";

export const httpLoggerOptions: Options = {
    logger,
    serializers: {
        req: (req) => ({
            id: req.id,
            method: req.method,
            url: req.url,
        }),
        res: (res) => ({
            statusCode: res.statusCode,
        }),
    },
    autoLogging: {
        ignore: (req) => req.url === "/api/health",
    },
    customProps: (req) => ({
        userId: req.user?.id,
        tenantId: req.tenant?.pharmacy.id,
    }),
};

export const httpLogger = pinoHttp(httpLoggerOptions);
