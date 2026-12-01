import { createLogger, memorySink } from '@adopt-dont-shop/observability';
import type { Transporter } from 'nodemailer';
import { describe, expect, it, vi } from 'vitest';

import { LOG_FIELDS } from '../../logger.js';
import type { QueuedEmail } from '../types.js';

import { createMailpitProvider } from './mailpit.js';

const makeMemoryLogger = () => {
  const sink = memorySink();
  return {
    logger: createLogger({ serviceName: 'test', fields: LOG_FIELDS, sink }),
    events: sink.events,
  };
};

const queuedEmail = (overrides: Partial<QueuedEmail> = {}): QueuedEmail =>
  ({
    emailId: 'email-1',
    fromEmail: 'noreply@example.com',
    fromName: 'Adopt',
    toEmail: 'adopter@example.com',
    ccEmails: [],
    bccEmails: [],
    subject: 'Reset your password',
    htmlContent: '<a href="https://app.example.com/reset?token=SECRET-TOKEN-123">Reset</a>',
    templateData: {},
    attachments: [],
    type: 'transactional',
    priority: 'normal',
    status: 'sending',
    maxRetries: 3,
    currentRetries: 0,
    metadata: {},
    tags: [],
    idempotencyKey: null,
    ...overrides,
  }) as QueuedEmail;

// Only sendMail is used; the rest of nodemailer's Transporter is irrelevant here.
const makeTransport = (sendMail: ReturnType<typeof vi.fn>): Pick<Transporter, 'sendMail'> =>
  ({ sendMail }) as unknown as Pick<Transporter, 'sendMail'>;

const config = { host: 'mailpit', port: 1025 };

describe('mailpit provider', () => {
  it('hands the rendered email to the capture inbox and reports its message id', async () => {
    const sendMail = vi.fn().mockResolvedValue({ messageId: '<captured-1@mailpit>' });
    const provider = createMailpitProvider({
      config,
      logger: makeMemoryLogger().logger,
      transport: makeTransport(sendMail),
    });

    const result = await provider.send(queuedEmail());

    expect(result).toEqual({ success: true, messageId: '<captured-1@mailpit>' });
    expect(sendMail).toHaveBeenCalledWith({
      from: 'Adopt <noreply@example.com>',
      to: 'adopter@example.com',
      subject: 'Reset your password',
      html: '<a href="https://app.example.com/reset?token=SECRET-TOKEN-123">Reset</a>',
      text: undefined,
    });
  });

  it('reports a failed send so the queue can retry it', async () => {
    const sendMail = vi.fn().mockRejectedValue(new Error('connect ECONNREFUSED'));
    const provider = createMailpitProvider({
      config,
      logger: makeMemoryLogger().logger,
      transport: makeTransport(sendMail),
    });

    const result = await provider.send(queuedEmail());

    expect(result).toEqual({ success: false, error: 'connect ECONNREFUSED' });
  });

  it('never logs recipients or rendered HTML, which carries one-time tokens (ADS-1257)', async () => {
    const { logger, events } = makeMemoryLogger();
    const ok = createMailpitProvider({
      config,
      logger,
      transport: makeTransport(vi.fn().mockResolvedValue({ messageId: 'm-1' })),
    });
    const failing = createMailpitProvider({
      config,
      logger,
      transport: makeTransport(vi.fn().mockRejectedValue(new Error('boom'))),
    });

    await ok.send(queuedEmail());
    await failing.send(queuedEmail());

    const logged = JSON.stringify(events);
    expect(events).toHaveLength(2);
    expect(logged).not.toContain('SECRET-TOKEN-123');
    expect(logged).not.toContain('adopter@example.com');
    expect(logged).not.toContain('Reset your password');
  });

  it('identifies itself as mailpit', () => {
    const provider = createMailpitProvider({
      config,
      logger: makeMemoryLogger().logger,
      transport: makeTransport(vi.fn()),
    });

    expect(provider.getName()).toBe('mailpit');
    expect(provider.validateConfiguration()).toBe(true);
  });
});
