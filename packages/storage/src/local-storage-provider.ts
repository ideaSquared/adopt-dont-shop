import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'fs-extra';
import {
  assertSafePathSegment,
  type FileInfo,
  type StorageCategory,
  type StorageProvider,
  type UploadResult,
} from './base-provider.js';
import { type LocalStorageConfig, type StorageLogger, resolveLogger } from './config.js';
import { isImageContentType, processImage } from './image-processing.js';

export class LocalStorageProvider implements StorageProvider {
  private readonly uploadDir: string;
  private readonly publicPath: string;
  private readonly logger: Required<StorageLogger>;

  constructor(localConfig: LocalStorageConfig, logger?: StorageLogger) {
    this.uploadDir = path.resolve(localConfig.directory);
    this.publicPath = localConfig.publicPath;
    this.logger = resolveLogger(logger);
  }

  async uploadFile(
    file: Buffer,
    originalName: string,
    contentType: string,
    category: StorageCategory = 'documents'
  ): Promise<UploadResult> {
    // Guard BEFORE the try so traversal can't be masked by the catch.
    assertSafePathSegment(category, 'category');
    try {
      const fileExtension = path.extname(originalName);
      const filename = `${randomUUID()}${fileExtension}`;
      const relativePath = path.join(category, filename);
      const fullPath = path.join(this.uploadDir, relativePath);

      // Ensure the category directory exists before writing. The constructor
      // also seeds the standard subdirs, but that runs asynchronously, so this
      // removes any ordering dependency on it.
      await fs.ensureDir(path.dirname(fullPath));

      let processedBuffer = file;

      // Process images only — non-image content (e.g. application/pdf) passes
      // through untouched.
      if (isImageContentType(contentType)) {
        processedBuffer = await processImage(file);
      }

      await fs.writeFile(fullPath, processedBuffer);

      const url = `${this.publicPath}/${relativePath.replace(/\\/g, '/')}`;

      this.logger.info('file uploaded locally', {
        key: relativePath,
        size: processedBuffer.length,
        category,
      });

      return {
        url,
        filename,
        size: processedBuffer.length,
      };
    } catch (error) {
      this.logger.error('failed to upload file to local storage', { category }, error);
      throw error;
    }
  }

  async deleteFile(filename: string, category: string = 'documents'): Promise<void> {
    // Guard BEFORE the try so traversal can't be masked by the catch.
    assertSafePathSegment(category, 'category');
    assertSafePathSegment(filename, 'filename');
    try {
      const filePath = path.join(this.uploadDir, category, filename);
      await fs.remove(filePath);
      this.logger.info('file deleted locally', { key: `${category}/${filename}` });
    } catch (error) {
      this.logger.error('failed to delete local file', { key: `${category}/${filename}` }, error);
      throw error;
    }
  }

  async getFileInfo(filename: string, category: string = 'documents'): Promise<FileInfo> {
    // Guard BEFORE the try — getFileInfo's catch maps errors to {exists:false},
    // which would otherwise silently swallow a traversal attempt.
    assertSafePathSegment(category, 'category');
    assertSafePathSegment(filename, 'filename');
    try {
      const filePath = path.join(this.uploadDir, category, filename);
      const stats = await fs.stat(filePath);
      return {
        exists: true,
        size: stats.size,
        modified: stats.mtime,
      };
    } catch {
      return { exists: false };
    }
  }

  getName(): string {
    return 'local';
  }

  validateConfiguration(): boolean {
    return Boolean(this.uploadDir);
  }

  supportsSignedUrls(): boolean {
    return false;
  }

  async getSignedUrl(): Promise<string> {
    throw new Error('Local storage provider does not generate signed URLs');
  }
}
