import rateLimit from '@fastify/rate-limit';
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
  'signAgreement',
  'getAgreementToSign',
  'getAgreement',
  'downloadAgreement',
  'getAgreementStatus',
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

  describe('POST /api/v1/applications/:applicationId/agreement/sign', () => {
    const URL = '/api/v1/applications/app-1/agreement/sign';
    const ADOPTER = { 'x-user-id': 'adopter-1', 'x-user-roles': 'adopter' };
    const PAYLOAD = {
      templateVersionId: 'ver-1',
      typedName: 'Jamie Rivers',
      consent: true,
      contentSha256: 'c'.repeat(64),
    };
    const SIGNED = {
      agreementId: 'agr-1',
      applicationId: 'app-1',
      rescueId: 'rsc-1',
      templateVersionId: 'ver-1',
      templateVersionNumber: 1,
      signedAt: '2026-06-01T00:00:00.000Z',
      pdfSha256: 'b'.repeat(64),
    };

    it('returns 201 with the signed record and forwards exactly what the adopter sent', async () => {
      mocks.signAgreement.mockResolvedValue({ agreement: SIGNED });

      const res = await app.inject({
        method: 'POST',
        url: URL,
        headers: ADOPTER,
        payload: PAYLOAD,
      });

      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({ success: true, data: SIGNED });
      expect(mocks.signAgreement.mock.calls[0][0]).toEqual({
        applicationId: 'app-1',
        ...PAYLOAD,
      });
    });

    it.each([
      [grpcStatus.UNAUTHENTICATED, 401],
      [grpcStatus.PERMISSION_DENIED, 403],
      [grpcStatus.NOT_FOUND, 404],
      [grpcStatus.ALREADY_EXISTS, 409],
      [grpcStatus.FAILED_PRECONDITION, 409],
      [grpcStatus.INVALID_ARGUMENT, 400],
    ])('maps gRPC status %i to HTTP %i', async (code, http) => {
      mocks.signAgreement.mockRejectedValue({ code, details: 'nope' });

      const res = await app.inject({
        method: 'POST',
        url: URL,
        headers: ADOPTER,
        payload: PAYLOAD,
      });

      expect(res.statusCode).toBe(http);
    });

    it.each([
      ['no typed name', { templateVersionId: 'ver-1', consent: true }],
      ['no consent flag', { templateVersionId: 'ver-1', typedName: 'Jamie Rivers' }],
      ['no template version', { typedName: 'Jamie Rivers', consent: true }],
      ['consent that is not a boolean', { ...PAYLOAD, consent: 'yes' }],
      ['an oversized typed name', { ...PAYLOAD, typedName: 'x'.repeat(401) }],
    ])('rejects %s without calling the service', async (_label, payload) => {
      const res = await app.inject({ method: 'POST', url: URL, headers: ADOPTER, payload });

      expect(res.statusCode).toBe(400);
      expect(mocks.signAgreement).not.toHaveBeenCalled();
    });
  });
  describe('GET /api/v1/applications/:applicationId/agreement/to-sign', () => {
    const url = '/api/v1/applications/app-1/agreement/to-sign';
    const headers = { 'x-user-id': 'adopter-1', 'x-user-roles': 'adopter' };

    it('returns the agreement to sign, or null when there is nothing to sign', async () => {
      const agreement = {
        templateVersionId: 'ver-1',
        title: 'Agreement',
        body: 'I will care for {{pet_name}}.',
        petName: 'Biscuit',
        rescueName: 'Happy Tails',
        contentSha256: 'c'.repeat(64),
      };
      mocks.getAgreementToSign.mockResolvedValueOnce({ agreement }).mockResolvedValueOnce({});

      const found = await app.inject({ method: 'GET', url, headers });
      expect(found.json()).toEqual({ success: true, data: agreement });
      expect(mocks.getAgreementToSign.mock.calls[0][0]).toEqual({ applicationId: 'app-1' });

      const none = await app.inject({ method: 'GET', url, headers });
      expect(none.statusCode).toBe(200);
      expect(none.json()).toEqual({ success: true, data: null });
    });

    it('answers 404 when the service hides the application', async () => {
      mocks.getAgreementToSign.mockRejectedValue({
        code: grpcStatus.NOT_FOUND,
        details: 'application not found',
      });
      expect((await app.inject({ method: 'GET', url, headers })).statusCode).toBe(404);
    });
  });

  describe('GET /api/v1/applications/:applicationId/agreement/status', () => {
    const url = '/api/v1/applications/app-1/agreement/status';

    it('returns the status, with a null agreement until it is signed', async () => {
      const agreement = { agreementId: 'agr-1', templateVersionNumber: 2 };
      const names = { petNameUnprintable: true, rescueNameUnprintable: false };
      mocks.getAgreementStatus
        .mockResolvedValueOnce({ enabled: true, awaitingSignature: true, ...names })
        .mockResolvedValueOnce({ enabled: true, awaitingSignature: false, agreement });

      const waiting = await app.inject({ method: 'GET', url, headers: STAFF });
      expect(waiting.json()).toEqual({
        success: true,
        data: { enabled: true, awaitingSignature: true, ...names, agreement: null },
      });
      expect(mocks.getAgreementStatus.mock.calls[0][0]).toEqual({ applicationId: 'app-1' });

      const signed = await app.inject({ method: 'GET', url, headers: STAFF });
      expect(signed.json()).toEqual({
        success: true,
        data: { enabled: true, awaitingSignature: false, agreement },
      });
    });

    it('answers 404 when the service hides the application', async () => {
      mocks.getAgreementStatus.mockRejectedValue({
        code: grpcStatus.NOT_FOUND,
        details: 'application not found',
      });
      expect((await app.inject({ method: 'GET', url, headers: STAFF })).statusCode).toBe(404);
    });
  });

  describe('agreement read routes', () => {
    const APP = '/api/v1/applications/11111111-1111-4111-8111-111111111111/agreement';
    const OWNER = { 'x-user-id': 'adopter-1', 'x-user-roles': 'adopter' };
    const PDF = Buffer.from('%PDF-1.4 bytes \u0000\u00ff');

    it('GET agreement returns the metadata', async () => {
      mocks.getAgreement.mockResolvedValue({
        agreement: { agreementId: 'a-1', pdfSha256: 'a'.repeat(64), signerUserId: 'adopter-1' },
      });
      const res = await app.inject({ method: 'GET', url: APP, headers: OWNER });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ success: true, data: { agreementId: 'a-1' } });
      expect(mocks.getAgreement.mock.calls[0][0]).toEqual({
        applicationId: '11111111-1111-4111-8111-111111111111',
      });
    });

    it('GET agreement/download returns the exact bytes with the download headers', async () => {
      mocks.downloadAgreement.mockResolvedValue({ pdf: PDF, pdfSha256: 'a'.repeat(64) });
      const res = await app.inject({ method: 'GET', url: `${APP}/download`, headers: OWNER });
      expect(res.statusCode).toBe(200);
      expect(res.rawPayload.equals(PDF)).toBe(true);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="adoption-agreement.pdf"'
      );
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
    });

    it('maps NOT_FOUND to 404 with no file headers', async () => {
      mocks.downloadAgreement.mockRejectedValue({
        code: grpcStatus.NOT_FOUND,
        details: 'agreement not found',
      });
      const res = await app.inject({ method: 'GET', url: `${APP}/download`, headers: OWNER });
      expect(res.statusCode).toBe(404);
      expect(res.headers['content-disposition']).toBeUndefined();
    });

    it('maps a failed integrity check to a generic 500 and never sends the file', async () => {
      mocks.downloadAgreement.mockRejectedValue({
        code: grpcStatus.INTERNAL,
        details: 'stored agreement failed its integrity check',
      });
      const res = await app.inject({ method: 'GET', url: `${APP}/download`, headers: OWNER });
      expect(res.statusCode).toBe(500);
      expect(res.headers['content-type']).not.toBe('application/pdf');
    });

    it('rate limits downloads to 30 a minute', async () => {
      mocks.downloadAgreement.mockResolvedValue({ pdf: PDF, pdfSha256: 'a'.repeat(64) });
      const limited = Fastify({ logger: false });
      await limited.register(rateLimit, { global: false, max: 1000, timeWindow: '1 minute' });
      registerAdoptionAgreementRoutes(limited, { client: mocks as unknown as ApplicationsClient });
      const statuses: number[] = [];
      for (let i = 0; i < 31; i++) {
        const res = await limited.inject({ method: 'GET', url: `${APP}/download`, headers: OWNER });
        statuses.push(res.statusCode);
      }
      await limited.close();
      expect(statuses[29]).toBe(200);
      expect(statuses[30]).toBe(429);
    });
  });
});
