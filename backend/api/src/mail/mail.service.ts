import { Global, Injectable, Logger, Module } from '@nestjs/common';
import { createTransport, Transporter } from 'nodemailer';
import { env } from '../config/env';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
}

/**
 * Sends transactional email via Resend HTTP API (when RESEND_API_KEY is set)
 * or over SMTP. In development it points at Mailpit (backend/docker-compose.yml),
 * which shows every email at http://localhost:8025.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger('Mail');
  private readonly transport: Transporter | null;

  constructor() {
    const e = env();
    if (e.RESEND_API_KEY) {
      this.transport = null;
      return;
    }
    this.transport = createTransport({
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE,
      auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASS } : undefined,
    });
  }

  /**
   * Sends without failing the caller's request: a mail outage must not block
   * sign-up or reset. Failures are logged for alerting.
   */
  async send(message: MailMessage): Promise<void> {
    const e = env();
    try {
      if (e.RESEND_API_KEY) {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${e.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: e.EMAIL_FROM,
            to: [message.to],
            subject: message.subject,
            text: message.text,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          throw new Error(`Resend HTTP ${res.status}${detail ? `: ${detail}` : ''}`);
        }
        return;
      }
      await this.transport!.sendMail({ from: e.EMAIL_FROM, ...message });
    } catch (err) {
      this.logger.error(`Email to ${message.to.replace(/^(.).*@/, '$1***@')} failed: ${(err as Error).message}`);
    }
  }

  link(path: string) {
    return `${env().APP_URL.replace(/\/$/, '')}${path}`;
  }
}

@Global()
@Module({ providers: [MailService], exports: [MailService] })
export class MailModule {}
