import { Router, Request, Response } from "express";
import v1Router from "./v1";

const router = Router();

router.get("/health", (_req: Request, res: Response) => {
    res.status(200).json({
        status: "Ok",
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
    });
});

router.use("/v1", v1Router);

export default router;
