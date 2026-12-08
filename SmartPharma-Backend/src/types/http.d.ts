import "http";
import type { AuthenticatedUser, TenantContext } from "./auth.types";

declare module "http" {
    interface IncomingMessage {
        user?: AuthenticatedUser;
        tenant?: TenantContext;
    }
}

declare global {
    namespace Express {
        interface Request {
            user?: AuthenticatedUser;
            tenant?: TenantContext;
        }
    }
}
