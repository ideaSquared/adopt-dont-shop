import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { deliversNoEmail, loadConfig } from './config.js';

const VALID_DB_URL = 'postgres://test:test@localhost:5432/test';

describe('loadConfig', () => {
  it('uses the documented defaults when no env vars are set (DATABASE_URL still required)', () => {
    const config = loadConfig({ DATABASE_URL: VALID_DB_URL });
    expect(config.port).toBe(5001);
    expect(config.grpcPort).toBe(6001);
    expect(config.host).toBe('0.0.0.0');
    expect(config.environment).toBe('development');
    expect(config.databaseUrl).toBe(VALID_DB_URL);
    expect(config.schema).toBe('notifications');
    expect(config.natsUrl).toBe('nats://nats:4222');
    expect(config.defaultFromEmail).toBe('noreply@adoptdontshop.app');
  });

  it('honours all env overrides when set', () => {
    const config = loadConfig({
      NOTIFICATIONS_PORT: '5500',
      NOTIFICATIONS_GRPC_PORT: '6500',
      NOTIFICATIONS_HOST: '127.0.0.1',
      NOTIFICATIONS_SCHEMA: 'notifications_test',
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://app.example.com',
      RESCUE_FRONTEND_URL: 'https://rescue.example.com',
      DATABASE_URL: 'postgres://prod:secret@db.example.com:5432/notifications',
      NATS_URL: 'nats://nats.internal:4222',
      // ADS-549: production needs a real email provider — console is
      // rejected (silent drop of every transactional email). Resend is
      // the production configuration.
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_test_key',
      DEFAULT_FROM_EMAIL: 'noreply@example.com',
      DEFAULT_FROM_NAME: 'Adopt Test',
      // Push provider — fcm in production, same ADS-549 rule.
      PUSH_PROVIDER: 'fcm',
      FCM_SERVICE_ACCOUNT_JSON: '{"type":"service_account"}',
      FCM_PROJECT_ID: 'gcp-project-id',
    });

    expect(config.port).toBe(5500);
    expect(config.grpcPort).toBe(6500);
    expect(config.host).toBe('127.0.0.1');
    expect(config.environment).toBe('production');
    expect(config.schema).toBe('notifications_test');
    expect(config.databaseUrl).toBe('postgres://prod:secret@db.example.com:5432/notifications');
    expect(config.natsUrl).toBe('nats://nats.internal:4222');
    expect(config.emailProvider).toEqual({
      kind: 'resend',
      apiKey: 're_test_key',
      fromEmail: 'noreply@example.com',
      fromName: 'Adopt Test',
      replyTo: undefined,
    });
    expect(config.emailWorkerEnabled).toBe(true);
    expect(config.pushProvider).toEqual({
      kind: 'fcm',
      serviceAccountJson: '{"type":"service_account"}',
      projectId: 'gcp-project-id',
    });
    expect(config.pushWorkerEnabled).toBe(true);
  });

  it('defaults to the console email + push providers in non-production environments', () => {
    const config = loadConfig({ DATABASE_URL: VALID_DB_URL });
    expect(config.emailProvider).toEqual({ kind: 'console' });
    expect(config.pushProvider).toEqual({ kind: 'console' });
  });

  it('builds email links from FRONTEND_URL, defaulting to the local client in development', () => {
    expect(loadConfig({ DATABASE_URL: VALID_DB_URL }).frontendUrl).toBe('http://localhost:3000');
    expect(
      loadConfig({ DATABASE_URL: VALID_DB_URL, FRONTEND_URL: ' https://app.example.com ' })
        .frontendUrl
    ).toBe('https://app.example.com');
  });

  it('builds staff invitation links from RESCUE_FRONTEND_URL, defaulting to the local rescue app in development', () => {
    expect(loadConfig({ DATABASE_URL: VALID_DB_URL }).rescueAppUrl).toBe('http://localhost:3002');
    expect(
      loadConfig({
        DATABASE_URL: VALID_DB_URL,
        RESCUE_FRONTEND_URL: ' https://rescue.example.com ',
      }).rescueAppUrl
    ).toBe('https://rescue.example.com');
  });

  it('builds admin reset links from ADMIN_FRONTEND_URL, defaulting to the local admin app in development', () => {
    expect(loadConfig({ DATABASE_URL: VALID_DB_URL }).adminAppUrl).toBe('http://localhost:3001');
    expect(
      loadConfig({
        DATABASE_URL: VALID_DB_URL,
        ADMIN_FRONTEND_URL: ' https://admin.example.com ',
      }).adminAppUrl
    ).toBe('https://admin.example.com');
  });

  // The prod/staging compose files pass `${ADMIN_FRONTEND_URL:-}`, so "unset"
  // reaches the service as an empty string as well as a missing key.
  it.each([{}, { ADMIN_FRONTEND_URL: '' }])(
    'still boots in production without ADMIN_FRONTEND_URL (%j), sending admin reset links to FRONTEND_URL',
    adminEnv => {
      const config = loadConfig({
        DATABASE_URL: VALID_DB_URL,
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'ethereal',
        PUSH_PROVIDER: 'none',
        FRONTEND_URL: 'https://app.example.com',
        RESCUE_FRONTEND_URL: 'https://rescue.example.com',
        ...adminEnv,
      });

      expect(config.adminAppUrl).toBe('https://app.example.com');
    }
  );

  it('uses ADMIN_FRONTEND_URL in production when it is set', () => {
    expect(
      loadConfig({
        DATABASE_URL: VALID_DB_URL,
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'ethereal',
        PUSH_PROVIDER: 'none',
        FRONTEND_URL: 'https://app.example.com',
        RESCUE_FRONTEND_URL: 'https://rescue.example.com',
        ADMIN_FRONTEND_URL: 'https://admin.example.com',
      }).adminAppUrl
    ).toBe('https://admin.example.com');
  });

  it('refuses to boot in production without RESCUE_FRONTEND_URL, since invitation links would be broken', () => {
    expect(() =>
      loadConfig({
        DATABASE_URL: VALID_DB_URL,
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'ethereal',
        PUSH_PROVIDER: 'none',
        FRONTEND_URL: 'https://app.example.com',
      })
    ).toThrow(/RESCUE_FRONTEND_URL/);
  });

  it('refuses to boot in production without FRONTEND_URL, since every email link would be broken', () => {
    expect(() =>
      loadConfig({
        DATABASE_URL: VALID_DB_URL,
        NODE_ENV: 'production',
        EMAIL_PROVIDER: 'ethereal',
        PUSH_PROVIDER: 'fcm',
        FCM_SERVICE_ACCOUNT_JSON: '{}',
        FCM_PROJECT_ID: 'p',
      })
    ).toThrow(/FRONTEND_URL/);
  });

  it('lets staging run the console email provider, so it sends no real email', () => {
    const staging = {
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://app.example.com',
      RESCUE_FRONTEND_URL: 'https://rescue.example.com',
      DATABASE_URL: VALID_DB_URL,
      EMAIL_PROVIDER: 'console',
      PUSH_PROVIDER: 'none',
    };
    expect(loadConfig({ ...staging, DEPLOY_ENV: 'staging' }).emailProvider).toEqual({
      kind: 'console',
    });
    expect(() => loadConfig({ ...staging, DEPLOY_ENV: 'production' })).toThrow(/EMAIL_PROVIDER/);
    expect(() => loadConfig(staging)).toThrow(/EMAIL_PROVIDER/);
  });

  it('lets staging capture email in Mailpit, and refuses that in production', () => {
    const staging = {
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://app.example.com',
      RESCUE_FRONTEND_URL: 'https://rescue.example.com',
      DATABASE_URL: VALID_DB_URL,
      EMAIL_PROVIDER: 'mailpit',
      MAILPIT_SMTP_HOST: 'mailpit',
      PUSH_PROVIDER: 'none',
    };
    expect(loadConfig({ ...staging, DEPLOY_ENV: 'staging' }).emailProvider).toEqual({
      kind: 'mailpit',
      host: 'mailpit',
      port: 1025,
    });
    expect(() => loadConfig({ ...staging, DEPLOY_ENV: 'production' })).toThrow(
      /not permitted in production/
    );
    expect(() => loadConfig(staging)).toThrow(/not permitted in production/);
  });

  it('reads the Mailpit SMTP port, and needs a host to send to', () => {
    expect(
      loadConfig({
        DATABASE_URL: VALID_DB_URL,
        EMAIL_PROVIDER: 'mailpit',
        MAILPIT_SMTP_HOST: 'localhost',
        MAILPIT_SMTP_PORT: '2525',
      }).emailProvider
    ).toEqual({ kind: 'mailpit', host: 'localhost', port: 2525 });
    expect(() => loadConfig({ DATABASE_URL: VALID_DB_URL, EMAIL_PROVIDER: 'mailpit' })).toThrow(
      /requires MAILPIT_SMTP_HOST/
    );
  });

  it('allows queued emails to be read back only where no real email is delivered', () => {
    expect(deliversNoEmail({ kind: 'console' })).toBe(true);
    expect(deliversNoEmail({ kind: 'mailpit', host: 'mailpit', port: 1025 })).toBe(true);
    expect(deliversNoEmail({ kind: 'ethereal' })).toBe(false);
    expect(
      deliversNoEmail({ kind: 'resend', apiKey: 'k', fromEmail: 'a@example.com', fromName: 'A' })
    ).toBe(false);
  });

  it("rejects PUSH_PROVIDER='console' in production", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        FRONTEND_URL: 'https://app.example.com',
        RESCUE_FRONTEND_URL: 'https://rescue.example.com',
        DATABASE_URL: VALID_DB_URL,
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 'k',
        DEFAULT_FROM_EMAIL: 'from@example.com',
        PUSH_PROVIDER: 'console',
      })
    ).toThrow(/not permitted in production/);
  });

  it("requires FCM_SERVICE_ACCOUNT_JSON when PUSH_PROVIDER='fcm'", () => {
    expect(() =>
      loadConfig({
        DATABASE_URL: VALID_DB_URL,
        PUSH_PROVIDER: 'fcm',
        FCM_PROJECT_ID: 'gcp-project-id',
      })
    ).toThrow(/requires FCM_SERVICE_ACCOUNT_JSON/);
  });

  it("accepts PUSH_PROVIDER='none' in production and turns the push worker off", () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      FRONTEND_URL: 'https://app.example.com',
      RESCUE_FRONTEND_URL: 'https://rescue.example.com',
      DATABASE_URL: VALID_DB_URL,
      EMAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 'k',
      DEFAULT_FROM_EMAIL: 'from@example.com',
      PUSH_PROVIDER: 'none',
    });
    expect(config.pushProvider).toEqual({ kind: 'none' });
    expect(config.pushWorkerEnabled).toBe(false);
  });

  it("does not need Firebase credentials when PUSH_PROVIDER='none'", () => {
    const config = loadConfig({
      DATABASE_URL: VALID_DB_URL,
      PUSH_PROVIDER: 'none',
      FCM_PROJECT_ID: '',
    });
    expect(config.pushProvider).toEqual({ kind: 'none' });
  });

  it('rejects an unknown PUSH_PROVIDER value', () => {
    expect(() => loadConfig({ DATABASE_URL: VALID_DB_URL, PUSH_PROVIDER: 'apns' })).toThrow(
      /PUSH_PROVIDER='apns' is not recognised \(expected 'console' \| 'fcm' \| 'none'\)/
    );
  });

  it("rejects EMAIL_PROVIDER='console' in production", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        FRONTEND_URL: 'https://app.example.com',
        RESCUE_FRONTEND_URL: 'https://rescue.example.com',
        DATABASE_URL: VALID_DB_URL,
        EMAIL_PROVIDER: 'console',
      })
    ).toThrow(/not permitted in production/);
  });

  it("requires RESEND_API_KEY when EMAIL_PROVIDER='resend'", () => {
    expect(() =>
      loadConfig({
        DATABASE_URL: VALID_DB_URL,
        EMAIL_PROVIDER: 'resend',
        DEFAULT_FROM_EMAIL: 'noreply@example.com',
      })
    ).toThrow(/requires RESEND_API_KEY/);
  });

  it('rejects an unknown EMAIL_PROVIDER value', () => {
    expect(() => loadConfig({ DATABASE_URL: VALID_DB_URL, EMAIL_PROVIDER: 'sendgrid' })).toThrow(
      /EMAIL_PROVIDER='sendgrid' is not recognised/
    );
  });

  it('honours EMAIL_WORKER_ENABLED=false', () => {
    const config = loadConfig({
      DATABASE_URL: VALID_DB_URL,
      EMAIL_WORKER_ENABLED: 'false',
    });
    expect(config.emailWorkerEnabled).toBe(false);
  });

  it('defaults weeklyDigestEnabled and applicationsGrpcUrl to off/unset (ADS-1270)', () => {
    const config = loadConfig({ DATABASE_URL: VALID_DB_URL });
    expect(config.weeklyDigestEnabled).toBe(false);
    expect(config.applicationsGrpcUrl).toBeUndefined();
  });

  it('honours WEEKLY_DIGEST_ENABLED=true and APPLICATIONS_GRPC_URL (ADS-1270)', () => {
    const config = loadConfig({
      DATABASE_URL: VALID_DB_URL,
      WEEKLY_DIGEST_ENABLED: 'true',
      APPLICATIONS_GRPC_URL: 'localhost:6004',
    });
    expect(config.weeklyDigestEnabled).toBe(true);
    expect(config.applicationsGrpcUrl).toBe('localhost:6004');
  });

  it('treats any value other than the literal "true" as WEEKLY_DIGEST_ENABLED=false', () => {
    const config = loadConfig({ DATABASE_URL: VALID_DB_URL, WEEKLY_DIGEST_ENABLED: 'yes' });
    expect(config.weeklyDigestEnabled).toBe(false);
  });

  it('rejects a non-numeric NOTIFICATIONS_PORT', () => {
    expect(() =>
      loadConfig({ NOTIFICATIONS_PORT: 'five-thousand', DATABASE_URL: VALID_DB_URL })
    ).toThrow(/NOTIFICATIONS_PORT must be a positive integer/);
  });

  it('rejects a non-numeric NOTIFICATIONS_GRPC_PORT', () => {
    expect(() =>
      loadConfig({ NOTIFICATIONS_GRPC_PORT: 'six-thousand', DATABASE_URL: VALID_DB_URL })
    ).toThrow(/NOTIFICATIONS_GRPC_PORT must be a positive integer/);
  });

  it('rejects a non-positive NOTIFICATIONS_PORT', () => {
    expect(() => loadConfig({ NOTIFICATIONS_PORT: '0', DATABASE_URL: VALID_DB_URL })).toThrow(
      /NOTIFICATIONS_PORT must be a positive integer/
    );
    expect(() => loadConfig({ NOTIFICATIONS_PORT: '-1', DATABASE_URL: VALID_DB_URL })).toThrow(
      /NOTIFICATIONS_PORT must be a positive integer/
    );
  });

  it('rejects an unset DATABASE_URL — the schema-per-service rule needs a connection string at boot', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL is required/);
    expect(() => loadConfig({ DATABASE_URL: '   ' })).toThrow(/DATABASE_URL is required/);
  });

  describe('file-mounted secrets (RESEND_API_KEY_FILE / FCM_SERVICE_ACCOUNT_JSON_FILE)', () => {
    let tmp: string;

    beforeEach(() => {
      tmp = mkdtempSync(join(tmpdir(), 'notifications-config-'));
    });

    afterEach(() => {
      rmSync(tmp, { recursive: true, force: true });
    });

    it('reads RESEND_API_KEY from RESEND_API_KEY_FILE when set', () => {
      const file = join(tmp, 'resend_api_key');
      writeFileSync(file, 're_from_file\n');

      const config = loadConfig({
        DATABASE_URL: VALID_DB_URL,
        EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY_FILE: file,
        DEFAULT_FROM_EMAIL: 'noreply@example.com',
      });

      expect(config.emailProvider).toEqual({
        kind: 'resend',
        apiKey: 're_from_file',
        fromEmail: 'noreply@example.com',
        fromName: "Adopt Don't Shop",
        replyTo: undefined,
      });
    });

    it('reads FCM_SERVICE_ACCOUNT_JSON from FCM_SERVICE_ACCOUNT_JSON_FILE when set', () => {
      const file = join(tmp, 'fcm_service_account_json');
      writeFileSync(file, '{"type":"service_account"}\n');

      const config = loadConfig({
        DATABASE_URL: VALID_DB_URL,
        PUSH_PROVIDER: 'fcm',
        FCM_SERVICE_ACCOUNT_JSON_FILE: file,
        FCM_PROJECT_ID: 'gcp-project-id',
      });

      expect(config.pushProvider).toEqual({
        kind: 'fcm',
        serviceAccountJson: '{"type":"service_account"}',
        projectId: 'gcp-project-id',
      });
    });

    it('refuses to guess when both RESEND_API_KEY and RESEND_API_KEY_FILE are set', () => {
      const file = join(tmp, 'resend_api_key');
      writeFileSync(file, 're_from_file');

      expect(() =>
        loadConfig({
          DATABASE_URL: VALID_DB_URL,
          EMAIL_PROVIDER: 'resend',
          RESEND_API_KEY: 're_env',
          RESEND_API_KEY_FILE: file,
          DEFAULT_FROM_EMAIL: 'noreply@example.com',
        })
      ).toThrow(/RESEND_API_KEY and RESEND_API_KEY_FILE are both set/);
    });
  });

  it('trims surrounding whitespace from string env values', () => {
    const config = loadConfig({
      NOTIFICATIONS_HOST: '  localhost  ',
      NOTIFICATIONS_SCHEMA: '  custom_schema  ',
      DATABASE_URL: '  ' + VALID_DB_URL + '  ',
    });
    expect(config.host).toBe('localhost');
    expect(config.schema).toBe('custom_schema');
    expect(config.databaseUrl).toBe(VALID_DB_URL);
  });
});
