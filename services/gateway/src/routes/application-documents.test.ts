import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AvScanUnavailableError, type AvScanClient } from '@adopt-dont-shop/lib.av-scan';
import { status as grpcStatus } from '@grpc/grpc-js';
import Fastify, { type FastifyInstance } from 'fastify';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ApplicationsClient } from '../grpc-clients/applications-client.js';

import { computeUploadSignature } from './uploads.js';

import {
  ALLOWED_DOCUMENT_MIME,
  registerApplicationDocumentsRoutes,
} from './application-documents.js';
import { quietLogger } from '../../test/helpers/test-logger.js';

const SIGNING_SECRET = 'test-doc-signing-secret';

// Default AV-scan stub: every route test below except the ADS-1241 block at
// the end is exercising unrelated behaviour, so scanning always passes.
const CLEAN_SCAN: AvScanClient = { scanBytes: async () => ({ clean: true }) };

function makeClient(): {
  client: ApplicationsClient;
  mocks: {
    addDocument: ReturnType<typeof vi.fn>;
    listDocuments: ReturnType<typeof vi.fn>;
    removeDocument: ReturnType<typeof vi.fn>;
  };
} {
  const mocks = {
    addDocument: vi.fn(),
    listDocuments: vi.fn(),
    removeDocument: vi.fn(),
  };
  const client = mocks as unknown as ApplicationsClient;
  return { client, mocks };
}

const ADOPTER = {
  'x-user-id': 'usr-1',
  'x-user-roles': 'adopter',
  'x-user-permissions': 'applications.update,applications.read',
};

// ADS-1034: the stored `url` is now the storage key (`category/filename`),
// not a directly-fetchable path — the route mints a signed URL from it on
// every read.
const DOC = {
  documentId: 'doc-1',
  applicationId: 'app-1',
  type: 'id_verification',
  filename: 'aaa.pdf',
  url: 'documents/aaa.pdf',
  uploadedAt: '2026-06-06T12:00:00.000Z',
  size: 1234,
  mimeType: 'application/pdf',
};

describe('application document routes', () => {
  let app: FastifyInstance;
  let tmp: string;
  let mocks: ReturnType<typeof makeClient>['mocks'];

  beforeEach(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'ads-docs-'));
    const { client, mocks: m } = makeClient();
    mocks = m;

    app = Fastify({ logger: false });
    // The multipart plugin is registered by server.ts in real boot; for
    // these route tests we register it here so POST can parse the body.
    const { default: multipart } = await import('@fastify/multipart');
    await app.register(multipart, { limits: { fileSize: 1_000_000, files: 1 } });
    await registerApplicationDocumentsRoutes(app, {
      logger: quietLogger,
      client,
      storage: {
        provider: 'local',
        local: { directory: tmp, publicPath: '/uploads' },
        s3: {},
      },
      signingSecret: SIGNING_SECRET,
      avScan: CLEAN_SCAN,
    });
  });

  afterEach(async () => {
    await app.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  function multipartBody(
    boundary: string,
    file: Buffer,
    filename: string,
    type: string,
    mimeType = 'application/pdf'
  ): Buffer {
    const enc = (s: string): Buffer => Buffer.from(s, 'utf8');
    return Buffer.concat([
      enc(
        `--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\n${type}\r\n` +
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
          `Content-Type: ${mimeType}\r\n\r\n`
      ),
      file,
      enc(`\r\n--${boundary}--\r\n`),
    ]);
  }

  it('POST uploads bytes, calls AddDocument with a storage key (not a raw URL), returns a signed URL', async () => {
    mocks.addDocument.mockResolvedValue({ document: DOC });
    const boundary = 'boundary123';
    const body = multipartBody(
      boundary,
      Buffer.from('%PDF-1.4 hello'),
      'aaa.pdf',
      'id_verification'
    );

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });

    expect(res.statusCode).toBe(201);
    const json = res.json() as {
      data: { id: string; type: string; mimeType: string; url: string };
    };
    expect(json.data.id).toBe('doc-1');
    expect(json.data.type).toBe('id_verification');
    expect(json.data.mimeType).toBe('application/pdf');
    // ADS-1034: the response URL is a signed /uploads-signed/ link, never
    // the raw storage path.
    expect(json.data.url).toMatch(/^\/uploads-signed\/\d+\/[0-9a-f]+\/documents\//);

    // AddDocument was called with a bare storage key (category/filename) —
    // never a directly-fetchable URL — for the private `documents` category.
    const [grpcReq] = mocks.addDocument.mock.calls[0];
    expect(grpcReq.applicationId).toBe('app-1');
    expect(grpcReq.type).toBe('id_verification');
    expect(grpcReq.url).toMatch(/^documents\/[0-9a-f-]+\.pdf$/);
    expect(grpcReq.size).toBeGreaterThan(0);
    expect(grpcReq.mimeType).toBe('application/pdf');
  });

  it('POST → generic error when the storage write fails, without leaking error detail (ADS-1226)', async () => {
    // Point storage.local.directory at a plain FILE, not a directory, so
    // the underlying ensureDir(category subdir) fails with an ENOTDIR error
    // whose message embeds the absolute path — detail that must never reach
    // the client.
    const blocker = join(tmp, 'blocker');
    writeFileSync(blocker, '');
    const { client: blockedClient } = makeClient();
    const blockedApp = Fastify({ logger: false });
    const { default: multipart } = await import('@fastify/multipart');
    await blockedApp.register(multipart, { limits: { fileSize: 1_000_000, files: 1 } });
    await registerApplicationDocumentsRoutes(blockedApp, {
      logger: quietLogger,
      client: blockedClient,
      storage: { provider: 'local', local: { directory: blocker, publicPath: '/uploads' }, s3: {} },
      signingSecret: SIGNING_SECRET,
      avScan: CLEAN_SCAN,
    });

    const boundary = 'b-storage-fail';
    const body = multipartBody(
      boundary,
      Buffer.from('%PDF-1.4 hello'),
      'aaa.pdf',
      'id_verification'
    );
    const res = await blockedApp.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toStrictEqual({ error: 'storage_write_failed' });
    expect(res.body).not.toMatch(/ENOTDIR|blocker|no such file|enoent/i);
    await blockedApp.close();
  });

  it('POST → generic error when multipart parsing fails, without leaking parser detail (ADS-1226)', async () => {
    const { client: smallLimitClient } = makeClient();
    const smallLimitApp = Fastify({ logger: false });
    const { default: multipart } = await import('@fastify/multipart');
    // A fileSize limit smaller than the upload forces @fastify/multipart to
    // reject the part mid-stream, throwing from part.toBuffer() inside the
    // route's try/catch.
    await smallLimitApp.register(multipart, { limits: { fileSize: 10, files: 1 } });
    await registerApplicationDocumentsRoutes(smallLimitApp, {
      logger: quietLogger,
      client: smallLimitClient,
      storage: { provider: 'local', local: { directory: tmp, publicPath: '/uploads' }, s3: {} },
      signingSecret: SIGNING_SECRET,
      avScan: CLEAN_SCAN,
    });

    const boundary = 'b-multipart-fail';
    const body = multipartBody(
      boundary,
      Buffer.from('%PDF-1.4 much longer than ten bytes'),
      'aaa.pdf',
      'id_verification'
    );
    const res = await smallLimitApp.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toStrictEqual({ error: 'invalid multipart request' });
    await smallLimitApp.close();
  });

  it('POST → 503 when no signing secret is configured (fail closed for private documents)', async () => {
    const { client: unsignedClient, mocks: unsignedMocks } = makeClient();
    const unsignedApp = Fastify({ logger: false });
    const { default: multipart } = await import('@fastify/multipart');
    await unsignedApp.register(multipart, { limits: { fileSize: 1_000_000, files: 1 } });
    await registerApplicationDocumentsRoutes(unsignedApp, {
      logger: quietLogger,
      client: unsignedClient,
      storage: { provider: 'local', local: { directory: tmp, publicPath: '/uploads' }, s3: {} },
      avScan: CLEAN_SCAN,
    });

    const boundary = 'b-no-secret';
    const body = multipartBody(boundary, Buffer.from('%PDF-1.4'), 'x.pdf', 'id_verification');
    const res = await unsignedApp.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });

    expect(res.statusCode).toBe(503);
    expect(unsignedMocks.addDocument).not.toHaveBeenCalled();
    await unsignedApp.close();
  });

  it('POST → 503 when signingSecret is an empty string (never mints a forgeable signature)', async () => {
    const { client: emptySecretClient, mocks: emptySecretMocks } = makeClient();
    const emptySecretApp = Fastify({ logger: false });
    const { default: multipart } = await import('@fastify/multipart');
    await emptySecretApp.register(multipart, { limits: { fileSize: 1_000_000, files: 1 } });
    await registerApplicationDocumentsRoutes(emptySecretApp, {
      logger: quietLogger,
      client: emptySecretClient,
      storage: { provider: 'local', local: { directory: tmp, publicPath: '/uploads' }, s3: {} },
      signingSecret: '',
      avScan: CLEAN_SCAN,
    });

    const boundary = 'b-empty-secret';
    const body = multipartBody(boundary, Buffer.from('%PDF-1.4'), 'x.pdf', 'id_verification');
    const res = await emptySecretApp.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });

    expect(res.statusCode).toBe(503);
    expect(emptySecretMocks.addDocument).not.toHaveBeenCalled();
    await emptySecretApp.close();
  });

  it('POST → 400 when the file part is missing', async () => {
    const boundary = 'b2';
    const body = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\nfoo\r\n--${boundary}--\r\n`
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(400);
    expect(mocks.addDocument).not.toHaveBeenCalled();
  });

  it('POST → 400 when the type field is missing', async () => {
    const boundary = 'b3';
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="x.pdf"\r\n` +
          `Content-Type: application/pdf\r\n\r\n`
      ),
      Buffer.from('hi'),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(400);
    expect(mocks.addDocument).not.toHaveBeenCalled();
  });

  it('POST rejects an anonymous request with 401 and never writes bytes (ADS-1035)', async () => {
    const boundary = 'b-anon';
    const body = multipartBody(
      boundary,
      Buffer.from('%PDF-1.4 hello'),
      'aaa.pdf',
      'id_verification'
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(401);
    expect(mocks.addDocument).not.toHaveBeenCalled();
    expect(existsSync(join(tmp, 'documents'))).toBe(false);
  });

  async function uploadPdf(): Promise<number> {
    const boundary = 'b-refused';
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: multipartBody(boundary, Buffer.from('%PDF-1.4 hello'), 'aaa.pdf', 'id_verification'),
    });
    return res.statusCode;
  }

  it.each([
    ['PERMISSION_DENIED', grpcStatus.PERMISSION_DENIED, 403],
    ['NOT_FOUND', grpcStatus.NOT_FOUND, 404],
    ['INVALID_ARGUMENT', grpcStatus.INVALID_ARGUMENT, 400],
  ])(
    'POST keeps no file when the applications service answers %s',
    async (_name, code, httpStatus) => {
      mocks.addDocument.mockRejectedValue({ code, details: 'refused' });

      expect(await uploadPdf()).toBe(httpStatus);
      expect(mocks.addDocument).toHaveBeenCalledTimes(1);
      expect(readdirSync(join(tmp, 'documents'))).toEqual([]);
    }
  );

  it.each([
    ['DEADLINE_EXCEEDED', grpcStatus.DEADLINE_EXCEEDED, 504],
    ['INTERNAL', grpcStatus.INTERNAL, 500],
  ])(
    'POST keeps the file when %s leaves it unclear whether the document was recorded',
    async (_name, code, httpStatus) => {
      mocks.addDocument.mockRejectedValue({ code, details: 'unclear' });

      expect(await uploadPdf()).toBe(httpStatus);
      expect(readdirSync(join(tmp, 'documents'))).toHaveLength(1);
    }
  );

  it('POST → 422 rejects an infected document and writes nothing to storage (ADS-1241)', async () => {
    const scanApp = Fastify({ logger: false });
    const { default: multipart } = await import('@fastify/multipart');
    await scanApp.register(multipart, { limits: { fileSize: 1_000_000, files: 1 } });
    const { client: scanClient, mocks: scanMocks } = makeClient();
    const scanBytes = vi
      .fn()
      .mockResolvedValue({ clean: false, signature: 'Win.Test.EICAR_HDB-1' });
    await registerApplicationDocumentsRoutes(scanApp, {
      logger: quietLogger,
      client: scanClient,
      storage: { provider: 'local', local: { directory: tmp, publicPath: '/uploads' }, s3: {} },
      signingSecret: SIGNING_SECRET,
      avScan: { scanBytes },
    });

    const boundary = 'b-scan-infected';
    const body = multipartBody(
      boundary,
      Buffer.from('%PDF-1.4 hello'),
      'aaa.pdf',
      'id_verification'
    );
    const res = await scanApp.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });

    expect(res.statusCode).toBe(422);
    expect((res.json() as { error: string }).error).toContain('Win.Test.EICAR_HDB-1');
    expect(scanMocks.addDocument).not.toHaveBeenCalled();
    expect(existsSync(join(tmp, 'documents'))).toBe(false);
    await scanApp.close();
  });

  it('POST → 503 fails closed when the scanner is unreachable (ADS-1241)', async () => {
    const scanApp = Fastify({ logger: false });
    const { default: multipart } = await import('@fastify/multipart');
    await scanApp.register(multipart, { limits: { fileSize: 1_000_000, files: 1 } });
    const { client: scanClient, mocks: scanMocks } = makeClient();
    const scanBytes = vi
      .fn()
      .mockRejectedValue(new AvScanUnavailableError('AV scanner unreachable at clamav:3310'));
    await registerApplicationDocumentsRoutes(scanApp, {
      logger: quietLogger,
      client: scanClient,
      storage: { provider: 'local', local: { directory: tmp, publicPath: '/uploads' }, s3: {} },
      signingSecret: SIGNING_SECRET,
      avScan: { scanBytes },
    });

    const boundary = 'b-scan-unreachable';
    const body = multipartBody(
      boundary,
      Buffer.from('%PDF-1.4 hello'),
      'aaa.pdf',
      'id_verification'
    );
    const res = await scanApp.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });

    expect(res.statusCode).toBe(503);
    expect(scanMocks.addDocument).not.toHaveBeenCalled();
    expect(existsSync(join(tmp, 'documents'))).toBe(false);
    await scanApp.close();
  });

  it('GET /:id/documents returns { data: view[] } with a freshly-signed URL per document', async () => {
    mocks.listDocuments.mockResolvedValue({ documents: [DOC] });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications/app-1/documents',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(200);
    const json = res.json() as { data: Array<{ id: string; url: string }> };
    expect(json.data).toHaveLength(1);
    expect(json.data[0].id).toBe('doc-1');
    expect(mocks.listDocuments.mock.calls[0][0]).toEqual({ applicationId: 'app-1' });

    // The URL is a valid signed link over the stored storage key, verifiable
    // with the same secret the gateway signs with.
    const match = json.data[0].url.match(/^\/uploads-signed\/(\d+)\/([0-9a-f]+)\/(.+)$/);
    expect(match).not.toBeNull();
    const [, expiresAtStr, signature, filePath] = match as unknown as [
      string,
      string,
      string,
      string,
    ];
    expect(filePath).toBe(DOC.url);
    expect(signature).toBe(
      computeUploadSignature(filePath, Number.parseInt(expiresAtStr, 10), SIGNING_SECRET)
    );
  });

  it('GET /:id/documents → 503 when no signing secret is configured', async () => {
    const { client: unsignedClient, mocks: unsignedMocks } = makeClient();
    unsignedMocks.listDocuments.mockResolvedValue({ documents: [DOC] });
    const unsignedApp = Fastify({ logger: false });
    await registerApplicationDocumentsRoutes(unsignedApp, {
      logger: quietLogger,
      client: unsignedClient,
      storage: { provider: 'local', local: { directory: tmp, publicPath: '/uploads' }, s3: {} },
      avScan: CLEAN_SCAN,
    });

    const res = await unsignedApp.inject({
      method: 'GET',
      url: '/api/v1/applications/app-1/documents',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(503);
    await unsignedApp.close();
  });

  it('GET /:id/documents → 503 when signingSecret is an empty string (never mints a forgeable signature)', async () => {
    const { client: emptySecretClient, mocks: emptySecretMocks } = makeClient();
    emptySecretMocks.listDocuments.mockResolvedValue({ documents: [DOC] });
    const emptySecretApp = Fastify({ logger: false });
    await registerApplicationDocumentsRoutes(emptySecretApp, {
      logger: quietLogger,
      client: emptySecretClient,
      storage: { provider: 'local', local: { directory: tmp, publicPath: '/uploads' }, s3: {} },
      signingSecret: '',
      avScan: CLEAN_SCAN,
    });

    const res = await emptySecretApp.inject({
      method: 'GET',
      url: '/api/v1/applications/app-1/documents',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(503);
    await emptySecretApp.close();
  });

  it('DELETE /:id/documents/:docId → 204', async () => {
    mocks.removeDocument.mockResolvedValue({});
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/applications/app-1/documents/doc-1',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(204);
    expect(mocks.removeDocument.mock.calls[0][0]).toEqual({
      applicationId: 'app-1',
      documentId: 'doc-1',
    });
  });

  it('maps gRPC NOT_FOUND → 404 on remove', async () => {
    mocks.removeDocument.mockRejectedValue({
      code: grpcStatus.NOT_FOUND,
      details: 'document not found',
    });
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/applications/app-1/documents/doc-x',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(404);
  });

  it('maps gRPC PERMISSION_DENIED → 403 on list', async () => {
    mocks.listDocuments.mockRejectedValue({
      code: grpcStatus.PERMISSION_DENIED,
      details: 'nope',
    });
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/applications/app-1/documents',
      headers: ADOPTER,
    });
    expect(res.statusCode).toBe(403);
  });

  it('POST → 400 when the MIME type is outside the allowlist (text/html)', async () => {
    const boundary = 'b-mime-reject';
    const body = multipartBody(
      boundary,
      Buffer.from('<html><script>alert(1)</script></html>'),
      'evil.html',
      'id_verification',
      'text/html'
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toMatch(/not allowed/);
    expect(mocks.addDocument).not.toHaveBeenCalled();
  });

  it('POST → 400 when the MIME type is outside the allowlist (application/octet-stream)', async () => {
    const boundary = 'b-exe-reject';
    const body = multipartBody(
      boundary,
      Buffer.from('MZ\x90\x00'),
      'malware.exe',
      'id_verification',
      'application/octet-stream'
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toMatch(/not allowed/);
    expect(mocks.addDocument).not.toHaveBeenCalled();
  });

  it('POST → 400 when the extension is disallowed even if MIME claims application/pdf', async () => {
    // Defence-in-depth: a lying Content-Type must not bypass the extension check.
    const boundary = 'b-ext-reject';
    const body = multipartBody(
      boundary,
      Buffer.from('MZ\x90\x00'),
      'malware.exe',
      'id_verification',
      'application/pdf'
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toMatch(/not allowed/);
    expect(mocks.addDocument).not.toHaveBeenCalled();
  });

  it('POST → 400 when magic bytes contradict the declared MIME (ADS-848)', async () => {
    // A real PDF body uploaded while CLAIMING to be a PNG (allowed name +
    // Content-Type). The byte-level sniff must catch the mismatch.
    const boundary = 'b-sniff-mismatch';
    const pdf = Buffer.from('%PDF-1.4\n%âãÏÓ\n1 0 obj<<>>endobj\n', 'binary');
    const body = multipartBody(boundary, pdf, 'fake.png', 'id_verification', 'image/png');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toMatch(/content does not match/i);
    expect(mocks.addDocument).not.toHaveBeenCalled();
  });

  it('POST → 400 when an image exceeds the dimension bomb-guard cap (ADS-848)', async () => {
    const boundary = 'b-image-bomb';
    // The guard only reads the header, so declare 8000x8000 (64 MP > the 50 MP
    // default cap) on an 8x8 JPEG. Encoding 64 MP for real times out on slow CI.
    const big = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 7, g: 7, b: 7 } },
    })
      .jpeg()
      .toBuffer();
    // SOF0 segment: marker (2 bytes), length (2), precision (1), height (2), width (2).
    const sof0 = big.indexOf(Buffer.from([0xff, 0xc0]));
    big.writeUInt16BE(8000, sof0 + 5);
    big.writeUInt16BE(8000, sof0 + 7);
    const body = multipartBody(boundary, big, 'huge.jpg', 'id_verification', 'image/jpeg');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toMatch(/dimensions/i);
    expect(mocks.addDocument).not.toHaveBeenCalled();
  });

  it('POST uploads a genuine image whose bytes match the declared type (ADS-848)', async () => {
    mocks.addDocument.mockResolvedValue({
      document: { ...DOC, filename: 'real.jpg', mimeType: 'image/jpeg' },
    });
    const boundary = 'b-genuine-image';
    const jpeg = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 7, g: 7, b: 7 } },
    })
      .jpeg()
      .toBuffer();
    const body = multipartBody(boundary, jpeg, 'real.jpg', 'id_verification', 'image/jpeg');
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/applications/app-1/documents',
      headers: { ...ADOPTER, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: body,
    });
    expect(res.statusCode).toBe(201);
    expect(mocks.addDocument).toHaveBeenCalledTimes(1);
  });

  it('ALLOWED_DOCUMENT_MIME export includes pdf and common image types', () => {
    expect(ALLOWED_DOCUMENT_MIME.has('application/pdf')).toBe(true);
    expect(ALLOWED_DOCUMENT_MIME.has('image/jpeg')).toBe(true);
    expect(ALLOWED_DOCUMENT_MIME.has('image/png')).toBe(true);
    expect(ALLOWED_DOCUMENT_MIME.has('text/html')).toBe(false);
    expect(ALLOWED_DOCUMENT_MIME.has('application/octet-stream')).toBe(false);
  });
});
