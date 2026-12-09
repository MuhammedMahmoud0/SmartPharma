import nodemailer, { type Transporter } from "nodemailer";
import { env } from "./env";
import { logger } from "./logger";

export interface MailMessage {
    to: string;
    subject: string;
    text: string;
    html: string;
}

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
    if (!transporter) {
        transporter = nodemailer.createTransport({
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_PORT === 465,
            auth:
                env.SMTP_USER && env.SMTP_PASSWORD
                    ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }
                    : undefined,
        });
    }

    return transporter;
}

export async function deliverMail(message: MailMessage): Promise<void> {
    if (env.MAIL_DRIVER === "console") {
        // Development only; env validation rejects this in production.
        logger.info({ to: message.to, subject: message.subject }, message.text);
        return;
    }

    await getTransporter().sendMail({
        from: env.MAIL_FROM,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
    });
}
