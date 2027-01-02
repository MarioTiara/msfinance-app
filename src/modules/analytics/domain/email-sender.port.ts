export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  metadata?: Record<string, unknown>;
}

export interface EmailSendResult {
  delivered: boolean;
  provider: string;
  messageId: string | null;
  error?: string;
}

/**
 * Pure outbound email port implemented in `infrastructure/`
 * (e.g. console adapter for dev/test, Resend/webhook adapter for production).
 */
export interface EmailSender {
  send(message: EmailMessage): Promise<EmailSendResult>;
}
