import { env } from "../config/env";
import type { PharmacyRole } from "../types/auth.types";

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

const ROLE_LABELS: Record<PharmacyRole, string> = {
    OWNER: "Owner",
    ADMIN: "Admin",
    PHARMACIST: "Pharmacist",
    INVENTORY_MANAGER: "Inventory manager",
};

export interface InvitationEmailInput {
    inviterName: string;
    pharmacyName: string;
    role: PharmacyRole;
    email: string;
    token: string;
}

export function invitationEmail(input: InvitationEmailInput): EmailContent {
    const baseUrl = env.APP_URL.replace(/\/+$/, "");
    const link = `${baseUrl}/invitations/accept#token=${input.token}`;
    const roleLabel = ROLE_LABELS[input.role];
    const subject = `Join ${input.pharmacyName} on SmartPharma`;
    const text = [
        `Hi,`,
        "",
        `${input.inviterName} invited you to join ${input.pharmacyName} as ${roleLabel} on SmartPharma.`,
        "",
        "Accept your invitation:",
        link,
        "",
        `This link expires in ${env.INVITATION_TTL_DAYS} days.`,
        `Sign in or register with ${input.email} before opening the link.`,
        "",
        "If you were not expecting this invitation, you can ignore this email.",
    ].join("\n");
    const html = `<!doctype html>
<html>
    <body style="font-family: Arial, sans-serif; color: #1f2937; line-height: 1.5; padding: 24px;">
        <h2 style="margin: 0 0 16px;">Join ${escapeHtml(input.pharmacyName)}</h2>
        <p style="margin: 0 0 16px;">
            ${escapeHtml(input.inviterName)} invited you to join
            ${escapeHtml(input.pharmacyName)} as ${escapeHtml(roleLabel)} on
            SmartPharma.
        </p>
        <p style="margin: 24px 0;">
            <a href="${escapeHtml(link)}" style="background: #0f766e; color: #ffffff; padding: 12px 20px; text-decoration: none; border-radius: 6px;">
                Accept invitation
            </a>
        </p>
        <p style="margin: 0 0 16px;">
            This link expires in ${env.INVITATION_TTL_DAYS} days. Sign in or
            register with ${escapeHtml(input.email)} before opening the link.
        </p>
        <p style="margin: 0 0 16px;">
            If you were not expecting this invitation, you can ignore this
            email.
        </p>
        <p style="margin: 24px 0 0;">
            <a href="${escapeHtml(baseUrl)}">Open SmartPharma</a>
        </p>
    </body>
</html>`;

    return { subject, text, html };
}
