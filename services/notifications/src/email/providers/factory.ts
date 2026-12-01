// Provider factory — selects an email provider by name. Boot wires
// the env-driven choice; tests construct providers directly.
//
// ADS-549 lesson preserved: in production, an unknown / unconfigured
// provider must NOT silently fall back to console — every transactional
// email would disappear into stdout. Callers (loadProvider() at boot)
// surface the error so the process can exit non-zero.

import type { EmailProvider } from '../types.js';

import { createConsoleProvider } from './console.js';
import { createEtherealProvider } from './ethereal.js';
import { createMailpitProvider, type MailpitProviderConfig } from './mailpit.js';
import { createResendProvider, type ResendProviderConfig } from './resend.js';
import { type ServiceLogger } from '../../logger.js';

export type EmailProviderConfig =
  | { kind: 'console' }
  | { kind: 'ethereal' }
  | ({ kind: 'mailpit' } & MailpitProviderConfig)
  | { kind: 'resend'; resend: ResendProviderConfig };

export type ProviderFactoryDeps = {
  config: EmailProviderConfig;
  logger: ServiceLogger;
};

export const createProvider = (deps: ProviderFactoryDeps): EmailProvider => {
  switch (deps.config.kind) {
    case 'console':
      return createConsoleProvider({ logger: deps.logger });
    case 'ethereal':
      return createEtherealProvider({ logger: deps.logger });
    case 'mailpit':
      return createMailpitProvider({ config: deps.config, logger: deps.logger });
    case 'resend':
      return createResendProvider({ config: deps.config.resend, logger: deps.logger });
  }
};
