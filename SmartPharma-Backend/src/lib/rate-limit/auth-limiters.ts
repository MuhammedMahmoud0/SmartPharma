import { env } from "../../config/env";
import {
    createRateLimiter,
    emailIpKey,
    ipKey,
    pharmacyIdKey,
    userIdKey,
} from "./limiters";
import { rateLimit } from "../../middlewares";

const loginIpEmailLimiter = createRateLimiter({
    keyPrefix: "rl:login:ip-email",
    points: 5,
    duration: 60,
    blockDuration: env.RATE_LIMIT_BLOCK_SECONDS,
});

const loginIpLimiter = createRateLimiter({
    keyPrefix: "rl:login:ip",
    points: 20,
    duration: 60,
    blockDuration: env.RATE_LIMIT_BLOCK_SECONDS,
});

const registerLimiter = createRateLimiter({
    keyPrefix: "rl:register:ip",
    points: 5,
    duration: 60,
});

const refreshLimiter = createRateLimiter({
    keyPrefix: "rl:refresh:ip",
    points: 30,
    duration: 60,
});

const otpVerifyLimiter = createRateLimiter({
    keyPrefix: "rl:otp:verify:ip",
    points: 10,
    duration: 60,
});

const otpResendLimiter = createRateLimiter({
    keyPrefix: "rl:otp:resend:ip-email",
    points: 5,
    duration: 60,
});

const forgotPasswordLimiter = createRateLimiter({
    keyPrefix: "rl:password:forgot:ip-email",
    points: 5,
    duration: 60,
});

const resetPasswordLimiter = createRateLimiter({
    keyPrefix: "rl:password:reset:ip",
    points: 5,
    duration: 60,
});

const googleLimiter = createRateLimiter({
    keyPrefix: "rl:google:ip",
    points: 10,
    duration: 60,
});

const createPharmacyLimiter = createRateLimiter({
    keyPrefix: "rl:pharmacy:create:user",
    points: 5,
    duration: 60 * 60,
    blockDuration: 60 * 60,
});

const invitationCreateUserLimiter = createRateLimiter({
    keyPrefix: "rl:invitation:create:user",
    points: 10,
    duration: 60 * 60,
    blockDuration: 60 * 60,
});

const invitationCreatePharmacyLimiter = createRateLimiter({
    keyPrefix: "rl:invitation:create:pharmacy",
    points: 30,
    duration: 60 * 60,
    blockDuration: 60 * 60,
});

const invitationAcceptUserLimiter = createRateLimiter({
    keyPrefix: "rl:invitation:accept:user",
    points: 10,
    duration: 60 * 60,
    blockDuration: 60 * 60,
});

export const loginRateLimit = rateLimit(loginIpEmailLimiter, emailIpKey);
export const loginIpRateLimit = rateLimit(loginIpLimiter, ipKey);
export const registerRateLimit = rateLimit(registerLimiter, ipKey);
export const refreshRateLimit = rateLimit(refreshLimiter, ipKey);
export const otpVerifyRateLimit = rateLimit(otpVerifyLimiter, ipKey);
export const otpResendRateLimit = rateLimit(otpResendLimiter, emailIpKey);
export const forgotPasswordRateLimit = rateLimit(
    forgotPasswordLimiter,
    emailIpKey
);
export const resetPasswordRateLimit = rateLimit(resetPasswordLimiter, ipKey);
export const googleRateLimit = rateLimit(googleLimiter, ipKey);
export const createPharmacyRateLimit = rateLimit(
    createPharmacyLimiter,
    userIdKey
);
export const invitationCreateUserRateLimit = rateLimit(
    invitationCreateUserLimiter,
    userIdKey
);
export const invitationCreatePharmacyRateLimit = rateLimit(
    invitationCreatePharmacyLimiter,
    pharmacyIdKey
);
export const invitationAcceptRateLimit = rateLimit(
    invitationAcceptUserLimiter,
    userIdKey
);
