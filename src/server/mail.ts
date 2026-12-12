import { createTransport, type Transporter } from "nodemailer";
import type { SmtpConfig } from "./auth-config";

let transport: { config: SmtpConfig; transporter: Transporter } | null = null;

/**
 * Sends a plain-text email through the configured SMTP server. `SMTP_URL` takes
 * the nodemailer form, e.g. `smtps://user:pass@smtp.example.com:465`.
 */
export async function sendMail(
  config: SmtpConfig,
  message: { to: string; subject: string; text: string },
): Promise<void> {
  if (transport?.config !== config)
    transport = { config, transporter: createTransport(config.url) };
  await transport.transporter.sendMail({ from: config.from, ...message });
}
