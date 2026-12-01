// MailpitProvider — hands every email to a self-hosted Mailpit capture inbox
// over SMTP. Nothing reaches a real mailbox and nothing leaves the stack:
// Mailpit accepts the message and shows the rendered email in its web UI.
// Used on staging (docker-compose.staging.yml).

import nodemailer, { type Transporter } from 'nodemailer';

import type { EmailProvider, ProviderSendResult, QueuedEmail } from '../types.js';

import { sanitizeEmail } from './base.js';
import { type ServiceLogger } from '../../logger.js';

// Without these caps a hung SMTP socket would stall the queue worker
// indefinitely (same limits as the Ethereal provider).
const SMTP_TIMEOUT_MS = 10_000;

export type MailpitProviderConfig = {
  host: string;
  port: number;
};

export type MailpitProviderDeps = {
  config: MailpitProviderConfig;
  logger: ServiceLogger;
  // Injected by tests; production builds the SMTP transport from config.
  transport?: Pick<Transporter, 'sendMail'>;
};

// Mailpit listens for plain, unauthenticated SMTP on the stack's private
// network, so there is no TLS and no login.
const createTransport = (config: MailpitProviderConfig): Transporter =>
  nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: false,
    ignoreTLS: true,
    connectionTimeout: SMTP_TIMEOUT_MS,
    greetingTimeout: SMTP_TIMEOUT_MS,
    socketTimeout: SMTP_TIMEOUT_MS,
  });

export const createMailpitProvider = (deps: MailpitProviderDeps): EmailProvider => {
  const transport = deps.transport ?? createTransport(deps.config);

  return {
    async send(email: QueuedEmail): Promise<ProviderSendResult> {
      try {
        const info = await transport.sendMail(sanitizeEmail(email));
        deps.logger.info('email.mailpit.send_ok', { messageId: info.messageId });
        return { success: true, messageId: info.messageId };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        deps.logger.error('email.mailpit.send_error', {
          type: email.type,
          errorClass: err instanceof Error ? err.name : null,
        });
        return { success: false, error: message };
      }
    },
    getName: () => 'mailpit',
    validateConfiguration: () => true,
  };
};
