import { Router } from "express";
import { authenticate, validate } from "../../middlewares";
import {
    changePassword,
    deleteSession,
    forgotPassword,
    login,
    logout,
    logoutAll,
    me,
    refresh,
    register,
    resendEmail,
    resetPassword,
    sessions,
    verifyEmail,
} from "./auth.controller";
import {
    changePasswordSchema,
    forgotPasswordSchema,
    loginSchema,
    logoutSchema,
    refreshSchema,
    registerSchema,
    resendEmailSchema,
    resetPasswordSchema,
    sessionParamsSchema,
    verifyEmailSchema,
} from "./auth.validation";

const router = Router();

router.post("/register", validate(registerSchema), register);
router.post("/login", validate(loginSchema), login);
router.post("/refresh", validate(refreshSchema), refresh);
router.post("/logout", validate(logoutSchema), logout);
router.post("/email/verify", validate(verifyEmailSchema), verifyEmail);
router.post("/email/resend", validate(resendEmailSchema), resendEmail);
router.post("/password/forgot", validate(forgotPasswordSchema), forgotPassword);
router.post("/password/reset", validate(resetPasswordSchema), resetPassword);
router.post(
    "/password/change",
    authenticate,
    validate(changePasswordSchema),
    changePassword
);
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
