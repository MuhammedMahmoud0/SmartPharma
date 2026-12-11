export interface CustomErrorOptions {
    code?: string;
    details?: unknown;
    headers?: Record<string, string>;
}

export class CustomError extends Error {
    public readonly status: "fail" | "error";

    constructor(
        message: string,
        public readonly statusCode: number = 500,
        public readonly options: CustomErrorOptions = {}
    ) {
        super(message);
        this.name = this.constructor.name;
        this.status = statusCode >= 500 ? "error" : "fail";
        Error.captureStackTrace(this, this.constructor);
    }
}

export class BadRequestError extends CustomError {
    constructor(
        message = "Bad request",
        details?: unknown,
        code = "BAD_REQUEST"
    ) {
        super(message, 400, { code, details });
    }
}

export class UnauthorizedError extends CustomError {
    constructor(message = "Unauthorized", code = "UNAUTHORIZED") {
        super(message, 401, { code });
    }
}

export class ForbiddenError extends CustomError {
    constructor(message = "Forbidden", code = "FORBIDDEN") {
        super(message, 403, { code });
    }
}

export class NotFoundError extends CustomError {
    constructor(message = "Resource not found", code = "NOT_FOUND") {
        super(message, 404, { code });
    }
}

export class ConflictError extends CustomError {
    constructor(message = "Conflict", code = "CONFLICT") {
        super(message, 409, { code });
    }
}

export class TooManyRequestsError extends CustomError {
    constructor(
        message = "Too many requests",
        retryAfterSeconds = 60,
        code = "TOO_MANY_REQUESTS"
    ) {
        super(message, 429, {
            code,
            headers: { "Retry-After": String(retryAfterSeconds) },
        });
    }
}

export class ServiceUnavailableError extends CustomError {
    constructor(message = "Service unavailable", code = "SERVICE_UNAVAILABLE") {
        super(message, 503, { code });
    }
}
