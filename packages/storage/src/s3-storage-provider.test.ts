import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { S3StorageProvider } from './s3-storage-provider.js';
import type { S3StorageConfig } from './config.js';

vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: vi.fn(async () => 'https://signed.example/object?sig=abc'),
}));

const fullConfig: S3StorageConfig = {
  bucket: 'my-bucket',
  region: 'eu-west-2',
  accessKeyId: 'key',
  secretAccessKey: 'secret',
};

type FakeClient = { send: ReturnType<typeof vi.fn> };

const makeClient = (): FakeClient => ({ send: vi.fn(async () => ({})) });

// The provider only depends on S3Client's `send`; a stub satisfies the contract
// without an `any` cast at the call site.
const asClient = (client: FakeClient): S3Client => client as unknown as S3Client;

afterEach(() => {
  vi.clearAllMocks();
});

describe('S3StorageProvider', () => {
  it('issues a PutObject and returns the S3 URL on upload', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    const result = await provider.uploadFile(
      Buffer.from('bytes'),
      'photo.jpg',
      'image/jpeg',
      'pets'
    );

    expect(client.send).toHaveBeenCalledTimes(1);
    const command = client.send.mock.calls[0][0];
    expect(command).toBeInstanceOf(PutObjectCommand);
    expect(command.input.Bucket).toBe('my-bucket');
    expect(command.input.Key).toBe(`pets/${result.filename}`);
    expect(command.input.ServerSideEncryption).toBe('AES256');
    expect(result.url).toBe(`https://my-bucket.s3.eu-west-2.amazonaws.com/pets/${result.filename}`);
    expect(result.size).toBe(5);
  });

  it('returns a CloudFront URL when a domain is configured', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(
      { ...fullConfig, cloudFrontDomain: 'cdn.example.com' },
      undefined,
      asClient(client)
    );

    const result = await provider.uploadFile(
      Buffer.from('x'),
      'doc.pdf',
      'application/pdf',
      'documents'
    );

    expect(result.url).toBe(`https://cdn.example.com/documents/${result.filename}`);
  });

  it('mints a signed url via the presigner', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    const url = await provider.getSignedUrl('file.jpg', 'pets', 120);

    expect(url).toBe('https://signed.example/object?sig=abc');
    expect(getSignedUrl).toHaveBeenCalledWith(expect.anything(), expect.anything(), {
      expiresIn: 120,
    });
  });

  it('identifies itself and supports signed urls', () => {
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(makeClient()));
    expect(provider.getName()).toBe('s3');
    expect(provider.supportsSignedUrls()).toBe(true);
    expect(provider.validateConfiguration()).toBe(true);
  });

  it('issues a DeleteObject for the category and filename', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    await provider.deleteFile('photo.jpg', 'pets');

    const command = client.send.mock.calls[0][0];
    expect(command).toBeInstanceOf(DeleteObjectCommand);
    expect(command.input).toEqual({ Bucket: 'my-bucket', Key: 'pets/photo.jpg' });
  });

  it('rethrows when the delete fails', async () => {
    const client = makeClient();
    client.send.mockRejectedValueOnce(new Error('boom'));
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    await expect(provider.deleteFile('photo.jpg', 'pets')).rejects.toThrow('boom');
  });

  it('reports size and modified time from a HeadObject', async () => {
    const client = makeClient();
    const modified = new Date('2026-01-01T00:00:00Z');
    client.send.mockResolvedValueOnce({ ContentLength: 42, LastModified: modified });
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    const info = await provider.getFileInfo('photo.jpg', 'pets');

    expect(client.send.mock.calls[0][0]).toBeInstanceOf(HeadObjectCommand);
    expect(info).toEqual({ exists: true, size: 42, modified });
  });

  it.each([
    ['a NotFound name', { name: 'NotFound' }],
    ['a NoSuchKey name', { name: 'NoSuchKey' }],
    ['a NotFound code', { Code: 'NotFound' }],
    ['a 404 status', { $metadata: { httpStatusCode: 404 } }],
  ])('maps %s to exists:false', async (_label, error) => {
    const client = makeClient();
    client.send.mockRejectedValueOnce(error);
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    await expect(provider.getFileInfo('missing.jpg', 'pets')).resolves.toEqual({ exists: false });
  });

  it('surfaces non-404 HeadObject failures instead of reporting a missing file', async () => {
    const client = makeClient();
    client.send.mockRejectedValueOnce({ name: 'AccessDenied', $metadata: { httpStatusCode: 403 } });
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    await expect(provider.getFileInfo('photo.jpg', 'pets')).rejects.toMatchObject({
      name: 'AccessDenied',
    });
  });

  it('reports misconfiguration and throws when used without full credentials', async () => {
    const provider = new S3StorageProvider(
      { bucket: 'only-bucket' },
      undefined,
      asClient(makeClient())
    );
    expect(provider.validateConfiguration()).toBe(false);
    await expect(
      provider.uploadFile(Buffer.from('x'), 'a.jpg', 'image/jpeg', 'pets')
    ).rejects.toThrow(/misconfigured/);
  });
});
