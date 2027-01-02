import { randomUUID } from "crypto";
import type {
  EmailMessage,
  EmailSendResult,
  EmailSender,
} from "@/modules/analytics/domain/email-sender.port";

/**
 * Default development/test email adapter. Records delivery without requiring
 * external SMTP/API credentials so local development and automated tests work cleanly.
 */
export class ConsoleEmailSender implements EmailSender {
  public readonly sentMessages: EmailMessage[] = [];

  constructor(private readonly logToConsole: boolean = false) {}

  public async send(message: EmailMessage): Promise<EmailSendResult> {
    this.sentMessages.push(message);
    const messageId = `console-${randomUUID()}`;
    if (this.logToConsole) {
      console.info(
        `[MSFinance Email][console] to=${message.to} subject="${message.subject}" id=${messageId}`,
      );
    }
    return {
      delivered: true,
      provider: "console",
      messageId,
    };
  }
}

/**
 * Resend HTTP API adapter (`EMAIL_PROVIDER=resend` + `RESEND_API_KEY`).
 * Uses built-in `fetch` with zero third-party SDK lock-in.
 */
export class ResendEmailSender implements EmailSender {
  constructor(
    private readonly apiKey: string,
    private readonly fromAddress: string,
    private readonly endpointUrl: string = "https://api.resend.com/emails",
  ) {}

  public async send(message: EmailMessage): Promise<EmailSendResult> {
    try {
      const response = await fetch(this.endpointUrl, {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: this.fromAddress,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          ...(message.html ? { html: message.html } : {}),
        }),
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => "");
        return {
          delivered: false,
          provider: "resend",
          messageId: null,
          error: `Resend API failed (${response.status}): ${bodyText.slice(0, 200)}`,
        };
      }

      const data = (await response.json().catch(() => ({}))) as { id?: string };
      return {
        delivered: true,
        provider: "resend",
        messageId: typeof data.id === "string" ? data.id : null,
      };
    } catch (error) {
      return {
        delivered: false,
        provider: "resend",
        messageId: null,
        error:
          error instanceof Error ? error.message : "Unknown Resend email error",
      };
    }
  }
}

/**
 * Generic HTTP Webhook email adapter (`EMAIL_PROVIDER=webhook` + `EMAIL_WEBHOOK_URL`).
 */
export class WebhookEmailSender implements EmailSender {
  constructor(
    private readonly webhookUrl: string,
    private readonly fromAddress: string,
    private readonly bearerToken?: string,
  ) {}

  public async send(message: EmailMessage): Promise<EmailSendResult> {
    try {
      const headers: Record<string, string> = {
        "content-type": "application/json",
      };
      if (this.bearerToken) {
        headers.authorization = `Bearer ${this.bearerToken}`;
      }

      const response = await fetch(this.webhookUrl, {
        method: "POST",
        headers,
        body: JSON.stringify({
          from: this.fromAddress,
          to: message.to,
          subject: message.subject,
          text: message.text,
          html: message.html ?? null,
          metadata: message.metadata ?? null,
        }),
      });

      if (!response.ok) {
        const bodyText = await response.text().catch(() => "");
        return {
          delivered: false,
          provider: "webhook",
          messageId: null,
          error: `Email webhook failed (${response.status}): ${bodyText.slice(0, 200)}`,
        };
      }

      const data = (await response.json().catch(() => ({}))) as { id?: string };
      return {
        delivered: true,
        provider: "webhook",
        messageId: typeof data.id === "string" ? data.id : `webhook-${randomUUID()}`,
      };
    } catch (error) {
      return {
        delivered: false,
        provider: "webhook",
        messageId: null,
        error:
          error instanceof Error ? error.message : "Unknown webhook email error",
      };
    }
  }
}

export function createEmailSenderFromEnv(): EmailSender {
  const provider = (process.env.EMAIL_PROVIDER ?? "console").trim().toLowerCase();
  const fromAddress =
    process.env.EMAIL_FROM?.trim() || "MSFinance <no-reply@msfinance.app>";

  if (provider === "resend" && process.env.RESEND_API_KEY?.trim()) {
    return new ResendEmailSender(
      process.env.RESEND_API_KEY.trim(),
      fromAddress,
    );
  }

  if (provider === "webhook" && process.env.EMAIL_WEBHOOK_URL?.trim()) {
    return new WebhookEmailSender(
      process.env.EMAIL_WEBHOOK_URL.trim(),
      fromAddress,
      process.env.EMAIL_WEBHOOK_SECRET?.trim() || undefined,
    );
  }

  return new ConsoleEmailSender(process.env.NODE_ENV === "development");
}

export const emailSender: EmailSender = createEmailSenderFromEnv();
