import { describe, expect, it } from 'vitest';

import { loadConfig } from './config.js';

const REQUIRED = {
  DATABASE_URL: 'postgres://test:test@localhost:5432/test',
};

describe('loadConfig', () => {
  it('uses the documented defaults when only the required env vars are set', () => {
    const config = loadConfig({ ...REQUIRED });
    expect(config.port).toBe(5005);
    expect(config.grpcPort).toBe(6005);
    expect(config.host).toBe('0.0.0.0');
    expect(config.environment).toBe('development');
    expect(config.databaseUrl).toBe(REQUIRED.DATABASE_URL);
    expect(config.schema).toBe('applications');
    expect(config.natsUrl).toBe('nats://nats:4222');
    expect(config.petsGrpcUrl).toBe('service-pets:6003');
    expect(config.authGrpcUrl).toBe('service-auth:6002');
    expect(config.rescueGrpcUrl).toBe('service-rescue:6004');
    expect(config.notificationsGrpcUrl).toBe('service-notifications:6001');
    expect(config.frontendUrl).toBe('http://localhost:3000');
    expect(config.applicationDraftPurge).toEqual({
      intervalMs: 24 * 60 * 60 * 1000,
      batchSize: 500,
    });
    expect(config.applicationStaffNudge).toEqual({
      intervalMs: 60 * 60 * 1000,
      inactivityDays: 3,
      batchSize: 200,
    });
    expect(config.applicationWaitlistInvites).toEqual({ intervalMs: 5 * 60 * 1000 });
    expect(config.adoptionCheckInDispatch).toEqual({ intervalMs: 60 * 60 * 1000, batchSize: 200 });
  });

  it('honours all env overrides when set', () => {
    const config = loadConfig({
      APPLICATIONS_PORT: '5500',
      APPLICATIONS_GRPC_PORT: '6500',
      APPLICATIONS_HOST: '127.0.0.1',
      APPLICATIONS_SCHEMA: 'applications_test',
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://prod:secret@db.example.com:5432/applications',
      NATS_URL: 'nats://nats.internal:4222',
      PETS_GRPC_URL: 'service-pets.internal:6003',
      AUTH_GRPC_URL: 'service-auth.internal:6002',
      RESCUE_GRPC_URL: 'service-rescue.internal:6004',
      NOTIFICATIONS_GRPC_URL: 'service-notifications.internal:6001',
      FRONTEND_URL: 'https://adoptdontshop.app',
      APPLICATION_DRAFT_PURGE_INTERVAL_MS: '3600000',
      APPLICATION_DRAFT_PURGE_BATCH_SIZE: '100',
      APPLICATION_STAFF_NUDGE_INTERVAL_MS: '1800000',
      APPLICATION_STAFF_NUDGE_INACTIVITY_DAYS: '5',
      APPLICATION_STAFF_NUDGE_BATCH_SIZE: '50',
      ADOPTION_CHECK_IN_DISPATCH_INTERVAL_MS: '900000',
      ADOPTION_CHECK_IN_DISPATCH_BATCH_SIZE: '25',
    });

    expect(config.port).toBe(5500);
    expect(config.grpcPort).toBe(6500);
    expect(config.host).toBe('127.0.0.1');
    expect(config.environment).toBe('production');
    expect(config.schema).toBe('applications_test');
    expect(config.databaseUrl).toBe('postgres://prod:secret@db.example.com:5432/applications');
    expect(config.natsUrl).toBe('nats://nats.internal:4222');
    expect(config.petsGrpcUrl).toBe('service-pets.internal:6003');
    expect(config.authGrpcUrl).toBe('service-auth.internal:6002');
    expect(config.rescueGrpcUrl).toBe('service-rescue.internal:6004');
    expect(config.notificationsGrpcUrl).toBe('service-notifications.internal:6001');
    expect(config.frontendUrl).toBe('https://adoptdontshop.app');
    expect(config.applicationDraftPurge).toEqual({ intervalMs: 3_600_000, batchSize: 100 });
    expect(config.applicationStaffNudge).toEqual({
      intervalMs: 1_800_000,
      inactivityDays: 5,
      batchSize: 50,
    });
    expect(config.adoptionCheckInDispatch).toEqual({ intervalMs: 900_000, batchSize: 25 });
  });

  it('rejects a non-numeric APPLICATIONS_PORT', () => {
    expect(() => loadConfig({ ...REQUIRED, APPLICATIONS_PORT: 'five-thousand' })).toThrow(
      /APPLICATIONS_PORT must be a positive integer/
    );
  });

  it('rejects a non-numeric APPLICATIONS_GRPC_PORT', () => {
    expect(() => loadConfig({ ...REQUIRED, APPLICATIONS_GRPC_PORT: 'six-thousand' })).toThrow(
      /APPLICATIONS_GRPC_PORT must be a positive integer/
    );
  });

  it('rejects a non-positive APPLICATIONS_PORT', () => {
    expect(() => loadConfig({ ...REQUIRED, APPLICATIONS_PORT: '0' })).toThrow(
      /APPLICATIONS_PORT must be a positive integer/
    );
  });

  it('rejects an unset DATABASE_URL', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL is required/);
  });

  it('reads the waitlist invite interval and rejects a non-positive one', () => {
    expect(
      loadConfig({ ...REQUIRED, APPLICATION_WAITLIST_INVITE_INTERVAL_MS: '60000' })
        .applicationWaitlistInvites.intervalMs
    ).toBe(60000);
    expect(() => loadConfig({ ...REQUIRED, APPLICATION_WAITLIST_INVITE_INTERVAL_MS: '0' })).toThrow(
      /APPLICATION_WAITLIST_INVITE_INTERVAL_MS/
    );
  });

  it('requires FRONTEND_URL in production, so reference request links never point at localhost', () => {
    expect(() => loadConfig({ ...REQUIRED, NODE_ENV: 'production' })).toThrow(
      /FRONTEND_URL is required in production/
    );
  });
});
