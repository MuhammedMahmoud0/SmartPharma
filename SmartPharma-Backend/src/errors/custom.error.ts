export class CustomError extends Error {
    public readonly status: "fail" | "error";

    constructor(
        message: string,
        public readonly statusCode: number = 500,
        public readonly options: {
            code?: string;
            details?: unknown;
        } = {},
    ) {
        super(message);
        this.name = this.constructor.name;
        this.status = statusCode >= 500 ? "error" : "fail";
        Error.captureStackTrace(this, this.constructor);
    }
}

export class BadRequestError extends CustomError {
    constructor(message = "Bad request", details?: unknown) {
        super(message, 400, { code: "BAD_REQUEST", details });
    }
}

export class UnauthorizedError extends CustomError {
    constructor(message = "Unauthorized") {
        super(message, 401, { code: "UNAUTHORIZED" });
    }
}

export class ForbiddenError extends CustomError {
    constructor(message = "Forbidden") {
        super(message, 403, { code: "FORBIDDEN" });
    }
}

export class NotFoundError extends CustomError {
    constructor(message = "Resource not found") {
        super(message, 404, { code: "NOT_FOUND" });
    }
}

export class ConflictError extends CustomError {
    constructor(message = "Conflict") {
        super(message, 409, { code: "CONFLICT" });
    }
}

export class TooManyRequestsError extends CustomError {
    constructor(message = "Too many requests") {
        super(message, 429, { code: "TOO_MANY_REQUESTS" });
    }
}
