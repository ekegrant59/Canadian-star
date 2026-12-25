'use client';

/**
 * Browser-side photo upload.
 *
 * Two hops, on purpose:
 *   1. Ask our server for a presigned Cloudflare R2 PUT URL. It authorizes the
 *      request, pins the key to the session artist's folder, and binds the
 *      validated Content-Type into the SigV4 signature.
 *   2. PUT the file straight to Cloudflare R2. The app server never touches
 *      file bytes.
 */

export class UploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadError';
  }
}

type SignedUploadResponse = {
  uploadUrl: string;
  publicId: string;
  publicUrl: string;
  contentType: string;
  expiresAt: number;
};

const MAX_UPLOAD_DIMENSION = 2000;
const UPLOAD_JPEG_QUALITY = 0.86;

/**
 * Re-encodes artist photos client-side before uploading to R2:
 *   - Applies EXIF orientation and strips EXIF/GPS metadata
 *   - Caps dimensions to 2000px without upscaling
 *   - Compresses large PNG/JPEG photos to ~150-400KB progressive-friendly JPEG/WebP
 * Falls back to the original file if the browser cannot decode it via canvas.
 */
async function optimizeImageForUpload(file: File): Promise<File> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return file;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_UPLOAD_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const targetType = file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, targetType, UPLOAD_JPEG_QUALITY),
    );
    if (!blob || blob.size === 0) return file;
    // Always use re-encoded output when we resized or when it's smaller/EXIF-stripped
    if (scale < 1 || blob.size <= file.size) {
      return new File([blob], file.name, { type: targetType });
    }
    return file;
  } catch {
    return file;
  }
}

/**
 * Uploads one photo directly to Cloudflare R2 and returns its object key
 * (`publicId`) and delivery URL.
 */
export async function uploadPhoto(file: File): Promise<{ publicId: string; url: string | null }> {
  const preparedFile = await optimizeImageForUpload(file);

  const signResponse = await fetch('/api/uploads/photo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contentType: preparedFile.type || 'image/jpeg',
      sizeBytes: preparedFile.size,
    }),
  });

  if (!signResponse.ok) {
    if (signResponse.status === 401 || signResponse.status === 403) {
      throw new UploadError('Your session has expired. Please sign in again.');
    }
    if (signResponse.status === 429) {
      throw new UploadError('Too many uploads. Please wait a moment and try again.');
    }

    const body = await signResponse.json().catch(() => null);
    throw new UploadError(
      (body as { error?: string } | null)?.error ??
        'Photo uploads are unavailable right now. Please try again later.',
    );
  }

  const signed = (await signResponse.json()) as SignedUploadResponse;

  const uploadResponse = await fetch(signed.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': signed.contentType },
    body: preparedFile,
  });

  if (!uploadResponse.ok) {
    throw new UploadError('The upload did not finish. Please try again.');
  }

  return { publicId: signed.publicId, url: signed.publicUrl ?? null };
}
