import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';

import { registerAdoptionAgreementRoutes } from './adoption-agreements.js';

const METHODS = [
  'saveAgreementTemplateVersion',
  'getCurrentAgreementTemplate',
  'listAgreementTemplateVersions',
  'getAgreementSettings',
  'updateAgreementSettings',
] as const;

const BASE = '/api/v1/rescues/rsc-1/adoption-agreement';

const STAFF = {
  'x-user-id': 'staff-1',
  'x-user-roles': 'rescue_staff',
  'x-user-permissions': 'rescues.update',
  'x-rescue-id': 'rsc-1',
};

const VERSION = {
  versionId: 'ver-1',
  rescueId: 'rsc-1',
  versionNumber: 1,
  title: 'Agreement',
  body: 'text',
  bodySha256: 'a'.repeat(64),
  createdBy: 'staff-1',
  createdAt: '2026-06-01T00:00:00.000Z',
};

describe('adoption agreement routes', () => {
  let app: FastifyInstance;
  let mocks: Record<(typeof METHODS)[number], ReturnType<typeof vi.fn>>;

  beforeEach(() => {
    mocks = Object.fromEntries(METHODS.map(m => [m, vi.fn()])) as typeof mocks;
    app = Fastify({ logger: false });
    // The routes only call the five agreement methods; the cast skips the rest of the client.
    registerAdoptionAgreementRoutes(app, { client: mocks as unknown as ApplicationsClient });
  });

  afterEach(async () => {
    await app.close();
  });

  it('POST template/versions returns 201 and forwards rescue id, title and body', async () => {
    mocks.saveAgreementTemplateVersion.mockResolvedValue({ version: VERSION });
    const res = await app.inject({
      method: 'POST',
      url: `${BASE}/template/versions`,
      headers: STAFF,
      payload: { title: 'Agreement', body: 'text' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ success: true, data: { versionNumber: 1 } });
    expect(mocks.saveAgreementTemplateVersion.mock.calls[0][0]).toEqual({
      rescueId: 'rsc-1',
      title: 'Agreement',
      body: 'text',
    });
  });

  it('POST template/versions rejects a body over the cap without calling the service', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${BASE}/template/versions`,
      headers: STAFF,
      payload: { title: 'Agreement', body: 'a'.repeat(20_001) },
    });
    expect(res.statusCode).toBe(400);
    expect(mocks.saveAgreementTemplateVersion).not.toHaveBeenCalled();
  });

  it('POST template/versions rejects a missing body', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `${BASE}/template/versions`,
      headers: STAFF,
      payload: { title: 'Agreement' },
    });
    expect(res.statusCode).toBe(400);
  });

  it('GET template returns the current version, or null when none is published', async () => {
    mocks.getCurrentAgreementTemplate.mockResolvedValueOnce({ version: VERSION });
    const found = await app.inject({ method: 'GET', url: `${BASE}/template`, headers: STAFF });
    expect(found.json()).toMatchObject({ data: { versionId: 'ver-1' } });

    mocks.getCurrentAgreementTemplate.mockResolvedValueOnce({});
    const none = await app.inject({ method: 'GET', url: `${BASE}/template`, headers: STAFF });
    expect(none.statusCode).toBe(200);
    expect(none.json()).toEqual({ success: true, data: null });
  });

  it('GET template/versions lists versions', async () => {
    mocks.listAgreementTemplateVersions.mockResolvedValue({ versions: [{ versionNumber: 2 }] });
    const res = await app.inject({
      method: 'GET',
      url: `${BASE}/template/versions`,
      headers: STAFF,
    });
    expect(res.json()).toEqual({ success: true, data: [{ versionNumber: 2 }] });
  });

  it('GET settings returns the setting', async () => {
    mocks.getAgreementSettings.mockResolvedValue({
      settings: { rescueId: 'rsc-1', enabled: false },
    });
    const res = await app.inject({ method: 'GET', url: `${BASE}/settings`, headers: STAFF });
    expect(res.json()).toEqual({ success: true, data: { rescueId: 'rsc-1', enabled: false } });
  });

  it('PUT settings forwards the flag and rejects a non-boolean', async () => {
    mocks.updateAgreementSettings.mockResolvedValue({
      settings: { rescueId: 'rsc-1', enabled: true },
    });
    const ok = await app.inject({
      method: 'PUT',
      url: `${BASE}/settings`,
      headers: STAFF,
      payload: { enabled: true },
    });
    expect(ok.statusCode).toBe(200);
    expect(mocks.updateAgreementSettings.mock.calls[0][0]).toEqual({
      rescueId: 'rsc-1',
      enabled: true,
    });

    const bad = await app.inject({
      method: 'PUT',
      url: `${BASE}/settings`,
      headers: STAFF,
      payload: { enabled: 'yes' },
    });
    expect(bad.statusCode).toBe(400);
  });

  it.each([
    [grpcStatus.PERMISSION_DENIED, 403],
    [grpcStatus.INVALID_ARGUMENT, 400],
    [grpcStatus.NOT_FOUND, 404],
  ])('maps gRPC status %i to HTTP %i through the shared error middleware', async (code, http) => {
    mocks.saveAgreementTemplateVersion.mockRejectedValue({ code, details: 'nope' });
    mocks.getAgreementSettings.mockRejectedValue({ code, details: 'nope' });

    const write = await app.inject({
      method: 'POST',
      url: `${BASE}/template/versions`,
      headers: STAFF,
      payload: { title: 'Agreement', body: 'text' },
    });
    const read = await app.inject({ method: 'GET', url: `${BASE}/settings`, headers: STAFF });

    expect(write.statusCode).toBe(http);
    expect(read.statusCode).toBe(http);
  });
});
