import { Router } from "express";
import { adminRouter } from "../../modules/admin";
import { authRouter } from "../../modules/auth";
import { pharmaciesRouter } from "../../modules/pharmacies";

const router = Router();

router.use("/auth", authRouter);
router.use("/admin", adminRouter);
router.use("/pharmacies", pharmaciesRouter);

export default router;
