import { Router } from "express";
import { authenticate, validate } from "../../middlewares";
import {
    deleteSession,
    login,
    logout,
    logoutAll,
    me,
    refresh,
    register,
    sessions,
} from "./auth.controller";
import {
    loginSchema,
    logoutSchema,
    refreshSchema,
    registerSchema,
    sessionParamsSchema,
} from "./auth.validation";

const router = Router();

router.post("/register", validate(registerSchema), register);
router.post("/login", validate(loginSchema), login);
router.post("/refresh", validate(refreshSchema), refresh);
router.post("/logout", validate(logoutSchema), logout);
router.get("/me", authenticate, me);
router.post("/logout-all", authenticate, logoutAll);
router.get("/sessions", authenticate, sessions);
router.delete(
    "/sessions/:id",
    authenticate,
    validate(sessionParamsSchema),
    deleteSession
);

export default router;
