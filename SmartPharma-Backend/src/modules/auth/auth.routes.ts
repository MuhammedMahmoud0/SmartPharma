import { Router } from "express";
import {
    forgotPasswordRateLimit,
    googleRateLimit,
    loginIpRateLimit,
    loginRateLimit,
    otpResendRateLimit,
    otpVerifyRateLimit,
    refreshRateLimit,
    registerRateLimit,
    resetPasswordRateLimit,
} from "../../lib/rate-limit";
import {
    authenticate,
    validate,
    requireTrustedOrigin,
} from "../../middlewares";
import {
    changePassword,
    deleteSession,
    forgotPassword,
    googleSignIn,
    linkGoogle,
    login,
    logout,
    logoutAll,
    me,
    refresh,
    register,
    resendEmail,
    resetPassword,
    sessions,
    unlinkGoogle,
    verifyEmail,
} from "./auth.controller";
import {
    changePasswordSchema,
    forgotPasswordSchema,
    googleSignInSchema,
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

router.post("/register", registerRateLimit, validate(registerSchema), register);
router.post(
    "/login",
    loginIpRateLimit,
    validate(loginSchema),
    loginRateLimit,
    login
);
router.post(
    "/google",
    requireTrustedOrigin,
    googleRateLimit,
    validate(googleSignInSchema),
    googleSignIn
);
router.post(
    "/google/link",
    requireTrustedOrigin,
    authenticate,
    googleRateLimit,
    validate(googleSignInSchema),
    linkGoogle
);
router.delete(
    "/google",
    requireTrustedOrigin,
    authenticate,
    googleRateLimit,
    unlinkGoogle
);
router.post(
    "/refresh",
    requireTrustedOrigin,
    refreshRateLimit,
    validate(refreshSchema),
    refresh
);
router.post("/logout", requireTrustedOrigin, validate(logoutSchema), logout);
router.post(
    "/email/verify",
    otpVerifyRateLimit,
    validate(verifyEmailSchema),
    verifyEmail
);
router.post(
    "/email/resend",
    validate(resendEmailSchema),
    otpResendRateLimit,
    resendEmail
);
router.post(
    "/password/forgot",
    validate(forgotPasswordSchema),
    forgotPasswordRateLimit,
    forgotPassword
);
router.post(
    "/password/reset",
    requireTrustedOrigin,
    resetPasswordRateLimit,
    validate(resetPasswordSchema),
    resetPassword
);
router.post(
    "/password/change",
    requireTrustedOrigin,
    authenticate,
    validate(changePasswordSchema),
    changePassword
);
router.get("/me", authenticate, me);
router.post("/logout-all", requireTrustedOrigin, authenticate, logoutAll);
router.get("/sessions", authenticate, sessions);
router.delete(
    "/sessions/:id",
    authenticate,
    validate(sessionParamsSchema),
    deleteSession
);

export default router;
