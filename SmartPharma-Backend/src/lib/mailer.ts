import { deliverMail, type MailMessage } from "../config/mail";

export type { MailMessage };

export async function sendMail(message: MailMessage): Promise<void> {
    await deliverMail(message);
}
