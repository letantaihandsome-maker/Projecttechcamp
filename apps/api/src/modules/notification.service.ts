import { Injectable } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { DatabaseService } from '../common/database/database.service';

@Injectable()
export class NotificationService {
  private transporter: nodemailer.Transporter | null = null;

  constructor(private readonly db: DatabaseService) {
    const host = process.env.SMTP_HOST || 'localhost';
    const port = Number(process.env.SMTP_PORT || 1025);
    const secure = process.env.SMTP_SECURE === 'true';
    const user = process.env.SMTP_USER || '';
    const pass = process.env.SMTP_PASS || '';
    this.transporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: user ? { user, pass } : undefined,
    });
  }

  async sendEmail(params: {
    to: string;
    subject: string;
    html: string;
    attachments?: Array<{ filename: string; content: Buffer }>;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      const from = process.env.MAIL_FROM || '"TechCamp Rental" <no-reply@techcamp.vn>';
      if (this.transporter) {
        await this.transporter.sendMail({
          from,
          to: params.to,
          subject: params.subject,
          html: params.html,
          attachments: params.attachments,
        });
      }
      await this.db
        .query(
          `INSERT INTO email_log(recipient_email, subject, status) VALUES ($1, $2, 'SENT')`,
          [params.to, params.subject],
        )
        .catch(() => undefined);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (process.env.NODE_ENV !== 'production') {
        console.log(`[Mail Dev Fallback] To: ${params.to} | Subject: ${params.subject}`);
      }
      await this.db
        .query(
          `INSERT INTO email_log(recipient_email, subject, status, error_message) VALUES ($1, $2, 'FAILED', $3)`,
          [params.to, params.subject, msg],
        )
        .catch(() => undefined);
      return { ok: false, error: msg };
    }
  }
}
