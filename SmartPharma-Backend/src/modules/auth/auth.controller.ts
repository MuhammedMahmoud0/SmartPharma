import type { Request, Response } from "express";
import { env } from "../../config/env";
import { NotFoundError, UnauthorizedError } from "../../errors/custom.error";
import { getAuthUser } from "../../lib/auth-context";
import {
    clearRefreshCookie,
    getRefreshTokenFromRequest,
    setRefreshCookie,
} from "../../lib/refresh-cookie";
import { hashRefreshToken } from "../../lib/refresh-token";
import { getValidatedBody, getValidatedParams } from "../../middlewares";
import { getUserMemberships, loginUser, registerUser } from "./auth.service";
import type { AuthSessionResult } from "./auth.types";
import type {
    ChangePasswordInput,
    ForgotPasswordInput,
    GoogleSignInInput,
    LoginInput,
    RegisterInput,
    ResendEmailInput,
    ResetPasswordInput,
    SessionParams,
    VerifyEmailInput,
} from "./auth.validation";
import {
    changePasswordForUser,
    requestPasswordReset,
    resendVerificationEmail,
    resetPasswordWithOtp,
    verifyEmailAddress,
} from "./otp/otp.service";
import {
    linkGoogleAccount,
    signInWithGoogle,
    unlinkGoogleAccount,
} from "./google.service";
import {
    listUserSessions,
    revokeAllSessionsForUser,
    revokeRefreshTokenByRawToken,
    revokeUserSession,
    rotateRefreshToken,
} from "./token/token.service";

function sendSession(res: Response, result: AuthSessionResult): void {
    setRefreshCookie(res, result.refreshToken);

    res.status(200).json({
        status: "success",
        data: {
            accessToken: result.accessToken,
            user: result.user,
            // Testing convenience only; production is cookie-only (D3).
            ...(env.NODE_ENV !== "production"
                ? { refreshToken: result.refreshToken }
                : {}),
        },
    });
}

export const register = async (_req: Request, res: Response) => {
    const input = getValidatedBody<RegisterInput>(res);
    const user = await registerUser(input);

    res.status(201).json({
        status: "success",
        data: { user },
    });
};

export const login = async (req: Request, res: Response) => {
    const input = getValidatedBody<LoginInput>(res);

    const result = await loginUser(input, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    sendSession(res, result);
};

export const googleSignIn = async (req: Request, res: Response) => {
    const { idToken } = getValidatedBody<GoogleSignInInput>(res);

    const result = await signInWithGoogle(idToken, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    sendSession(res, result);
};

export const linkGoogle = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const { idToken } = getValidatedBody<GoogleSignInInput>(res);

    const linked = await linkGoogleAccount(user.id, idToken, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    res.status(200).json({
        status: "success",
        data: { user: linked },
    });
};

export const unlinkGoogle = async (req: Request, res: Response) => {
    const user = getAuthUser(req);

    await unlinkGoogleAccount(user.id, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    res.status(204).send();
};

export const refresh = async (req: Request, res: Response) => {
    const rawToken = getRefreshTokenFromRequest(req);

    if (!rawToken) {
        throw new UnauthorizedError(
            "Refresh token is required",
            "INVALID_REFRESH_TOKEN"
        );
    }

    const result = await rotateRefreshToken(rawToken, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    sendSession(res, result);
};

export const logout = async (req: Request, res: Response) => {
    const rawToken = getRefreshTokenFromRequest(req);

    if (rawToken) {
        await revokeRefreshTokenByRawToken(rawToken);
    }

    clearRefreshCookie(res);
    res.status(204).send();
};

export const logoutAll = async (req: Request, res: Response) => {
    const user = getAuthUser(req);

    await revokeAllSessionsForUser(user.id);

    clearRefreshCookie(res);
    res.status(204).send();
};

export const sessions = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const currentToken = getRefreshTokenFromRequest(req);
    const sessionsList = await listUserSessions(user.id, currentToken);

    res.status(200).json({
        status: "success",
        data: { sessions: sessionsList },
    });
};

export const deleteSession = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const { id } = getValidatedParams<SessionParams>(res);

    const revoked = await revokeUserSession(user.id, id);
    if (!revoked) {
        throw new NotFoundError("Session not found");
    }

    const currentToken = getRefreshTokenFromRequest(req);
    if (currentToken && hashRefreshToken(currentToken) === revoked.tokenHash) {
        clearRefreshCookie(res);
    }

    res.status(204).send();
};

export const verifyEmail = async (req: Request, res: Response) => {
    const { email, code } = getValidatedBody<VerifyEmailInput>(res);

    const user = await verifyEmailAddress(email, code, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    res.status(200).json({
        status: "success",
        data: { user },
    });
};

export const resendEmail = async (req: Request, res: Response) => {
    const { email } = getValidatedBody<ResendEmailInput>(res);

    await resendVerificationEmail(email);

    res.status(202).json({
        status: "success",
        message: "If the account needs verification, a new code has been sent.",
    });
};

export const forgotPassword = async (req: Request, res: Response) => {
    const { email } = getValidatedBody<ForgotPasswordInput>(res);

    await requestPasswordReset(email);

    res.status(202).json({
        status: "success",
        message: "If the account exists, a password reset code has been sent.",
    });
};

export const resetPassword = async (req: Request, res: Response) => {
    const { email, code, password } = getValidatedBody<ResetPasswordInput>(res);

    await resetPasswordWithOtp(email, code, password, {
        ipAddress: req.ip,
        userAgent: req.get("user-agent"),
    });

    clearRefreshCookie(res);

    res.status(200).json({
        status: "success",
        message: "Password updated.",
    });
};

export const changePassword = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const { currentPassword, newPassword } =
        getValidatedBody<ChangePasswordInput>(res);
    const currentToken = getRefreshTokenFromRequest(req);

    await changePasswordForUser(
        user.id,
        currentPassword,
        newPassword,
        currentToken,
        {
            ipAddress: req.ip,
            userAgent: req.get("user-agent"),
        }
    );

    res.status(204).send();
};

export const me = async (req: Request, res: Response) => {
    const user = getAuthUser(req);
    const memberships = await getUserMemberships(user.id);

    res.status(200).json({
        status: "success",
        data: { user, memberships },
    });
};
