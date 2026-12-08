import { Router } from "express";
import { authRouter } from "../../modules/auth";
import { pharmaciesRouter } from "../../modules/pharmacies";

const router = Router();

router.use("/auth", authRouter);
router.use("/pharmacies", pharmaciesRouter);

export default router;
