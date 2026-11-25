import "http";

declare module "http" {
    interface IncomingMessage {
        user?: { id: string };
        tenant?: { id: string };
    }
}

declare global {
    namespace Express {
        interface Request {
            user?: { id: string };
            tenant?: { id: string };
        }
    }
}
