import sharp from 'sharp';

// Cap decoded pixels so a small-on-disk image declaring extreme header
// dimensions (e.g. 100000x100000) can't make sharp allocate
// width*height*channels bytes and OOM the process. Hard-coded here to keep the
// package free of monolith config coupling.
const MAX_IMAGE_PIXELS = 100_000_000;

// processImage always re-encodes to JPEG, whatever the input format.
export const PROCESSED_IMAGE_CONTENT_TYPE = 'image/jpeg';

// Only images are processed — non-image content (e.g. application/pdf) is
// stored untouched by both providers.
export const isImageContentType = (contentType: string): boolean =>
  contentType.startsWith('image/');

// Shared by every provider so local and S3 store identical bytes for the same
// upload.
// Fails closed: an image sharp cannot process is rejected, never stored as-is.
export async function processImage(buffer: Buffer): Promise<Buffer> {
  // rotate() with no arguments auto-orients from EXIF, so portrait phone photos
  // stay upright once the orientation tag is stripped on output.
  const image = sharp(buffer, { limitInputPixels: MAX_IMAGE_PIXELS }).rotate();
  const metadata = await image.metadata();

  // Resize if too large (max 1920x1080)
  // metadata().width ignores EXIF orientation; autoOrient holds the oriented size.
  if (metadata.autoOrient.width > 1920) {
    return await image
      .resize(1920, 1080, {
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 85 })
      .toBuffer();
  }

  // Always re-encode (JPEG stays JPEG): metadata() only parses the header, so
  // returning the original bytes would keep EXIF/GPS data and accept corrupt
  // pixel data. sharp drops metadata on output by default.
  return await image.jpeg({ quality: 90 }).toBuffer();
}
