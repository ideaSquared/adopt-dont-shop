import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DeleteObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import sharp from 'sharp';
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

const uploadedBody = (client: FakeClient): Buffer => client.send.mock.calls[0][0].input.Body;

const makeJpeg = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#ff0000' } }).jpeg();

afterEach(() => {
  vi.clearAllMocks();
});

describe('S3StorageProvider', () => {
  it('issues a PutObject and returns the S3 URL on upload', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    const result = await provider.uploadFile(
      await makeJpeg(64, 64).toBuffer(),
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
    expect(result.size).toBe(uploadedBody(client).length);
  });

  it('strips EXIF metadata (including GPS) from an image before storing it', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));
    const withGps = await makeJpeg(64, 64)
      .withExif({
        IFD0: { Copyright: 'private-gps-owner' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' },
      })
      .toBuffer();
    expect((await sharp(withGps).metadata()).exif).toBeDefined();

    await provider.uploadFile(withGps, 'photo.jpg', 'image/jpeg', 'pets');

    const metadata = await sharp(uploadedBody(client)).metadata();
    expect(metadata.format).toBe('jpeg');
    expect(metadata.exif).toBeUndefined();
  });

  it('downscales an oversized image to fit within 1920x1080 before storing it', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));
    const oversized = await makeJpeg(4000, 3000).toBuffer();

    const result = await provider.uploadFile(oversized, 'big.jpg', 'image/jpeg', 'pets');

    const stored = uploadedBody(client);
    const metadata = await sharp(stored).metadata();
    expect(metadata.width).toBeLessThanOrEqual(1920);
    expect(metadata.height).toBeLessThanOrEqual(1080);
    expect(result.size).toBe(stored.length);
  });

  it('labels a re-encoded image with the JPEG content type it is stored as', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));
    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#00ff00' },
    })
      .png()
      .toBuffer();

    await provider.uploadFile(png, 'cat.png', 'image/png', 'pets');

    expect((await sharp(uploadedBody(client)).metadata()).format).toBe('jpeg');
    expect(client.send.mock.calls[0][0].input.ContentType).toBe('image/jpeg');
  });

  it('rejects an image that cannot be decoded instead of storing the original bytes', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    await expect(
      provider.uploadFile(Buffer.from('not really an image'), 'bad.png', 'image/png', 'pets')
    ).rejects.toThrow();

    expect(client.send).not.toHaveBeenCalled();
  });

  it('stores a non-image upload untouched', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));
    const pdfBytes = Buffer.from('%PDF-1.4 fake pdf body', 'utf8');

    const result = await provider.uploadFile(pdfBytes, 'form.pdf', 'application/pdf', 'documents');

    const input = client.send.mock.calls[0][0].input;
    expect(input.Body.equals(pdfBytes)).toBe(true);
    expect(input.ContentType).toBe('application/pdf');
    expect(result.size).toBe(pdfBytes.length);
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

  it('deletes the object stored under the category and filename', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    await provider.deleteFile('form.pdf', 'documents');

    const command = client.send.mock.calls[0][0];
    expect(command).toBeInstanceOf(DeleteObjectCommand);
    expect(command.input).toEqual({ Bucket: 'my-bucket', Key: 'documents/form.pdf' });
  });

  it('surfaces a failed delete to the caller', async () => {
    const client = makeClient();
    client.send.mockRejectedValueOnce(new Error('AccessDenied'));
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    await expect(provider.deleteFile('form.pdf')).rejects.toThrow('AccessDenied');
  });

  it('refuses to delete outside the category', async () => {
    const client = makeClient();
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    await expect(provider.deleteFile('../secret.pdf')).rejects.toThrow();

    expect(client.send).not.toHaveBeenCalled();
  });

  it('reports the size and modified date of a stored object', async () => {
    const client = makeClient();
    const modified = new Date('2026-01-02T03:04:05Z');
    client.send.mockResolvedValueOnce({ ContentLength: 42, LastModified: modified });
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    const info = await provider.getFileInfo('form.pdf');

    expect(client.send.mock.calls[0][0]).toBeInstanceOf(HeadObjectCommand);
    expect(info).toEqual({ exists: true, size: 42, modified });
  });

  it.each([
    ['a NotFound name', { name: 'NotFound' }],
    ['a NoSuchKey code', { Code: 'NoSuchKey' }],
    ['a 404 status', { $metadata: { httpStatusCode: 404 } }],
  ])('reports a missing object as not existing (%s)', async (_label, error) => {
    const client = makeClient();
    client.send.mockRejectedValueOnce(error);
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    expect(await provider.getFileInfo('gone.pdf')).toEqual({ exists: false });
  });

  it('does not report an object as missing when S3 denies access', async () => {
    const client = makeClient();
    const denied = Object.assign(new Error('AccessDenied'), {
      $metadata: { httpStatusCode: 403 },
    });
    client.send.mockRejectedValueOnce(denied);
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(client));

    await expect(provider.getFileInfo('form.pdf')).rejects.toThrow('AccessDenied');
  });

  it('identifies itself and supports signed urls', () => {
    const provider = new S3StorageProvider(fullConfig, undefined, asClient(makeClient()));
    expect(provider.getName()).toBe('s3');
    expect(provider.supportsSignedUrls()).toBe(true);
    expect(provider.validateConfiguration()).toBe(true);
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
