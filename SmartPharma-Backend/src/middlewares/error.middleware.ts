import { Request, Response, NextFunction } from "express";
import {
    CustomError,
    BadRequestError,
    NotFoundError,
} from "../errors/custom.error";
import { env } from "../config/env";
import { logger } from "../config/logger";

export const notFoundMiddleware = (
    req: Request,
    _res: Response,
    next: NextFunction
) => {
    next(new NotFoundError(`Route ${req.method} ${req.originalUrl} not found`));
};

function getRequestId(req: Request): string | undefined {
    const id = (req as Request & { id?: unknown }).id;

    if (typeof id === "string") {
        return id;
    }
    if (typeof id === "number") {
        return String(id);
    }

    const header = req.headers["x-request-id"];
    return typeof header === "string" ? header : undefined;
}

const errorHandlerMiddleware = (
    err: any,
    req: Request,
    res: Response,
    next: NextFunction
) => {
    if (res.headersSent) {
        next(err);
        return;
    }

    const isProd = env.NODE_ENV === "production";

    let error: CustomError;

    if (err instanceof CustomError) {
        error = err;
    } else if (err?.type === "entity.parse.failed") {
        error = new BadRequestError(
            "Invalid JSON body",
            undefined,
            "INVALID_JSON"
        );
    } else if (err?.type === "entity.too.large") {
        error = new CustomError("Request body is too large", 413, {
            code: "PAYLOAD_TOO_LARGE",
        });
    } else {
        error = new CustomError(
            isProd
                ? "Internal server error"
                : (err?.message ?? "Unknown error"),
            500,
            { code: "INTERNAL_ERROR" }
        );
    }

    if (!(err instanceof CustomError) && error.statusCode >= 500) {
        (req.log ?? logger).error({ err }, "Unhandled error");
    }

    if (error.options.headers) {
        for (const [name, value] of Object.entries(error.options.headers)) {
            res.setHeader(name, value);
        }
    }

    const requestId = getRequestId(req);

    res.status(error.statusCode).json({
        status: error.status,
        message: error.message,
        ...(error.options.code ? { code: error.options.code } : {}),
        ...(error.options.details !== undefined
            ? { details: error.options.details }
            : {}),
        ...(requestId ? { requestId } : {}),
        ...(!isProd && err?.stack ? { stack: err.stack } : {}),
    });
};

export default errorHandlerMiddleware;
