import { Request, Response, NextFunction } from "express";
import {
    CustomError,
    BadRequestError,
    ConflictError,
    NotFoundError,
    UnauthorizedError,
} from "../errors/custom.error";
import { env } from "../config/env";
import { logger } from "../config/logger";

export const notFoundMiddleware = (
    req: Request,
    _res: Response,
    next: NextFunction,
) => {
    next(new NotFoundError(`Route ${req.method} ${req.originalUrl} not found`));
};

const errorHandlerMiddleware = (
    err: any,
    req: Request,
    res: Response,
    _next: NextFunction,
) => {
    const isProd = env.NODE_ENV === "production";

    if (err.type === "entity.parse.failed") {
        err = new BadRequestError("Invalid JSON body");
    }

    const isKnown = err instanceof CustomError;
    const statusCode = isKnown ? err.statusCode : 500;

    if (!isKnown) {
        (req.log ?? logger).error({ err }, "Unhandled error");
    }

    res.status(statusCode).json({
        status: statusCode >= 500 ? "error" : "fail",
        message: isKnown || !isProd ? err.message : "Internal server error",
        ...(isKnown && err.options.code && { code: err.options.code }),
        ...(!isProd && { stack: err.stack }),
    });
};

export default errorHandlerMiddleware;
