import { env } from "../config/env";

export interface EmailContent {
    subject: string;
    text: string;
    html: string;
}

function escapeHtml(value: string): string {
    return value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function layout(
    heading: string,
    intro: string,
    code: string,
    footer: string
): string {
    return `<!doctype html>
<html>
    <body style="font-family: Arial, sans-serif; color: #1f2937; line-height: 1.5; padding: 24px;">
        <h2 style="margin: 0 0 16px;">${heading}</h2>
        <p style="margin: 0 0 16px;">${intro}</p>
        <p style="font-size: 24px; font-weight: 700; letter-spacing: 6px; margin: 24px 0;">
            <strong>${code}</strong>
        </p>
        <p style="margin: 0 0 16px;">${footer}</p>
        <p style="margin: 24px 0 0;">
            <a href="${escapeHtml(env.APP_URL)}">Open SmartPharma</a>
        </p>
    </body>
</html>`;
}

export function verificationEmail(
    firstName: string,
    code: string
): EmailContent {
    const subject = "Verify your SmartPharma email";
    const text = [
        `Hi ${firstName},`,
        "",
        `Your SmartPharma verification code is ${code}.`,
        `It expires in ${env.OTP_TTL_MINUTES} minutes.`,
        "",
        "If you did not create an account, you can ignore this email.",
        "",
        env.APP_URL,
    ].join("\n");
    const html = layout(
        "Verify your email",
        `Hi ${escapeHtml(firstName)}, use the code below to verify your SmartPharma account.`,
        code,
        `This code expires in ${env.OTP_TTL_MINUTES} minutes. If you did not create an account, you can ignore this email.`
    );

    return { subject, text, html };
}

export function passwordResetEmail(
    firstName: string,
    code: string
): EmailContent {
    const subject = "Reset your SmartPharma password";
    const text = [
        `Hi ${firstName},`,
        "",
        `Your SmartPharma password reset code is ${code}.`,
        `It expires in ${env.OTP_TTL_MINUTES} minutes.`,
        "",
        "If you did not request a password reset, you can ignore this email.",
        "",
        env.APP_URL,
    ].join("\n");
    const html = layout(
        "Reset your password",
        `Hi ${escapeHtml(firstName)}, use the code below to reset your SmartPharma password.`,
        code,
        `This code expires in ${env.OTP_TTL_MINUTES} minutes. If you did not request a password reset, you can ignore this email.`
    );

    return { subject, text, html };
}
