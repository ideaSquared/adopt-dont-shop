import { randomUUID } from 'node:crypto';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  assertSafePathSegment,
  type FileInfo,
  type StorageCategory,
  type StorageProvider,
  type UploadResult,
} from './base-provider.js';
import { type S3StorageConfig, type StorageLogger, resolveLogger } from './config.js';
import {
  isImageContentType,
  PROCESSED_IMAGE_CONTENT_TYPE,
  processImage,
} from './image-processing.js';

type ValidatedS3Config = {
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  cloudFrontDomain?: string;
};

const DEFAULT_SIGNED_URL_TTL_SECONDS = 5 * 60;

const IMAGE_CONTENT_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);

const isInlineSafeContentType = (contentType: string): boolean =>
  IMAGE_CONTENT_TYPES.has(contentType);

export class S3StorageProvider implements StorageProvider {
  private readonly config: S3StorageConfig;
  private readonly validated: ValidatedS3Config | null;
  private readonly client: S3Client;
  private readonly logger: Required<StorageLogger>;

  constructor(s3Config: S3StorageConfig, logger?: StorageLogger, client?: S3Client) {
    this.config = s3Config;
    this.validated = S3StorageProvider.validate(s3Config);
    this.logger = resolveLogger(logger);
    this.client =
      client ??
      new S3Client({
        region: s3Config.region ?? 'us-east-1',
        credentials:
          s3Config.accessKeyId && s3Config.secretAccessKey
            ? {
                accessKeyId: s3Config.accessKeyId,
                secretAccessKey: s3Config.secretAccessKey,
              }
            : undefined,
      });
  }

  private static validate(s3Config: S3StorageConfig): ValidatedS3Config | null {
    if (
      !s3Config.bucket ||
      !s3Config.region ||
      !s3Config.accessKeyId ||
      !s3Config.secretAccessKey
    ) {
      return null;
    }
    return {
      bucket: s3Config.bucket,
      region: s3Config.region,
      accessKeyId: s3Config.accessKeyId,
      secretAccessKey: s3Config.secretAccessKey,
      cloudFrontDomain: s3Config.cloudFrontDomain,
    };
  }

  private requireConfig(): ValidatedS3Config {
    if (!this.validated) {
      throw new Error(
        'S3 storage provider misconfigured: bucket, region, accessKeyId and secretAccessKey are required'
      );
    }
    return this.validated;
  }

  async uploadFile(
    file: Buffer,
    originalName: string,
    contentType: string,
    category: StorageCategory = 'documents'
  ): Promise<UploadResult> {
    const { bucket } = this.requireConfig();
    const ext = path.extname(originalName);
    const filename = `${randomUUID()}${ext}`;
    const key = this.objectKey(category, filename);

    // Non-image uploads land with Content-Disposition: attachment so a browser
    // never renders an HTML/PDF polyglot inline from the CDN origin. Images use
    // their content-type as declared so they can be embedded with <img>.
    const contentDisposition = isInlineSafeContentType(contentType) ? undefined : 'attachment';

    try {
      // Same processing as the local provider: images are re-encoded (dropping
      // EXIF/GPS) and capped in size; an undecodable image throws here, before
      // anything is sent to S3. The stored bytes are then JPEG, so the object
      // is labelled as such.
      const isImage = isImageContentType(contentType);
      const body = isImage ? await processImage(file) : file;

      await this.client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: isImage ? PROCESSED_IMAGE_CONTENT_TYPE : contentType,
          // Defence-in-depth: enforce SSE-S3 even if the bucket default is misconfigured.
          ServerSideEncryption: 'AES256',
          ...(contentDisposition ? { ContentDisposition: contentDisposition } : {}),
        })
      );

      const url = this.buildUrl(key);

      // Do not log `url` — for private categories the URL is a credential-equivalent
      // identifier. Key + size are enough for ops correlation.
      this.logger.info('file uploaded to S3', { key, size: body.length, category });

      return { url, filename, size: body.length };
    } catch (error) {
      this.logger.error('failed to upload file to S3', { key, category }, error);
      throw error;
    }
  }

  async deleteFile(filename: string, category: string = 'documents'): Promise<void> {
    const { bucket } = this.requireConfig();
    const key = this.objectKey(category, filename);
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: key,
        })
      );
      this.logger.info('file deleted from S3', { key });
    } catch (error) {
      this.logger.error('failed to delete file from S3', { key }, error);
      throw error;
    }
  }

  async getFileInfo(filename: string, category: string = 'documents'): Promise<FileInfo> {
    const { bucket } = this.requireConfig();
    const key = this.objectKey(category, filename);
    try {
      const response = await this.client.send(
        new HeadObjectCommand({
          Bucket: bucket,
          Key: key,
        })
      );
      return {
        exists: true,
        size: response.ContentLength ?? 0,
        modified: response.LastModified ?? new Date(),
      };
    } catch (error) {
      // Only "not found" maps to exists:false. AccessDenied, throttling, network
      // errors must surface so callers don't make decisions on a misleading
      // "doesn't exist" answer (e.g. orphan-cleanup deciding the DB row is stale).
      if (S3StorageProvider.isNotFoundError(error)) {
        return { exists: false };
      }
      this.logger.error('S3 HeadObject failed', { key }, error);
      throw error;
    }
  }

  // Build the S3 object key, rejecting any traversal in the segments.
  private objectKey(category: string, filename: string): string {
    assertSafePathSegment(category, 'category');
    assertSafePathSegment(filename, 'filename');
    return `${category}/${filename}`;
  }

  private static isNotFoundError(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) {
      return false;
    }
    const candidate = error as {
      name?: unknown;
      Code?: unknown;
      $metadata?: { httpStatusCode?: unknown };
    };
    if (candidate.name === 'NotFound' || candidate.name === 'NoSuchKey') {
      return true;
    }
    if (candidate.Code === 'NotFound' || candidate.Code === 'NoSuchKey') {
      return true;
    }
    return candidate.$metadata?.httpStatusCode === 404;
  }

  getName(): string {
    return 's3';
  }

  validateConfiguration(): boolean {
    return this.validated !== null;
  }

  supportsSignedUrls(): boolean {
    return true;
  }

  async getSignedUrl(
    filename: string,
    category: string = 'documents',
    expiresInSeconds: number = DEFAULT_SIGNED_URL_TTL_SECONDS
  ): Promise<string> {
    const { bucket } = this.requireConfig();
    const key = this.objectKey(category, filename);
    const command = new GetObjectCommand({ Bucket: bucket, Key: key });
    return getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
  }

  private buildUrl(key: string): string {
    // Stored on the upload row for backwards compatibility with existing callers
    // that read the URL directly. Private content is *not* served from this URL —
    // the caller rewrites the URL for private categories to route through an
    // auth-gated serve route.
    if (this.config.cloudFrontDomain) {
      return `https://${this.config.cloudFrontDomain}/${key}`;
    }
    return `https://${this.config.bucket}.s3.${this.config.region}.amazonaws.com/${key}`;
  }
}
