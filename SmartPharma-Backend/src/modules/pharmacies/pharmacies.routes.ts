import { Router } from "express";
import { authenticate, tenant } from "../../middlewares";
import { getCurrentPharmacy } from "./pharmacies.controller";

const router = Router();

router.get("/current", authenticate, tenant, getCurrentPharmacy);

export default router;
