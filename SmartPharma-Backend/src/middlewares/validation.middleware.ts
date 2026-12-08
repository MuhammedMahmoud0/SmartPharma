import type { RequestHandler, Response } from "express";
import { ZodError, type z } from "zod";
import { BadRequestError } from "../errors/custom.error";

/**
 * Parses `{ body, query, params }` with the given schema and stores the
 * result on `res.locals.validated`. Schemas should model all three keys
 * and default the ones the endpoint does not use.
 */
export const validate = <T extends z.ZodType>(schema: T): RequestHandler => {
    return async (req, res, next) => {
        try {
            const validated = await schema.parseAsync({
                body: req.body,
                query: req.query,
                params: req.params,
            });

            res.locals.validated = validated;
            next();
        } catch (error) {
            if (error instanceof ZodError) {
                next(
                    new BadRequestError(
                        "Validation failed",
                        error.issues.map((issue) => ({
                            field: issue.path.join("."),
                            message: issue.message,
                        })),
                        "VALIDATION_ERROR"
                    )
                );
                return;
            }

            next(error);
        }
    };
};

export function getValidatedBody<T>(res: Response): T {
    return (res.locals.validated as { body: T }).body;
}

export function getValidatedQuery<T>(res: Response): T {
    return (res.locals.validated as { query: T }).query;
}

export function getValidatedParams<T>(res: Response): T {
    return (res.locals.validated as { params: T }).params;
}
