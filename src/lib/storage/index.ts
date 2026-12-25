import 'server-only';

import { randomUUID } from 'node:crypto';
import { createPresignedPutUrl, deleteR2Object, getR2Config, getR2PublicUrlBase } from './r2';

/**
 * Media storage backed by Cloudflare R2 (§4.2).
 *
 * The browser uploads directly to R2 with a short-lived SigV4 presigned PUT
 * URL, so the app server never proxies file bytes.
 *
 * WHAT IS STORED IN THE DATABASE: the object key (e.g. `artists/<id>/<uuid>`),
 * never a hardcoded origin when avoidable. Delivery URLs are built at render
 * time by `mediaUrl()` / `publicMediaUrl()`.
 */

export const PHOTO_CONSTRAINTS = {
  maxBytes: 10 * 1024 * 1024,
  allowedFormats: ['jpg', 'jpeg', 'png', 'webp'] as const,
  allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'] as const,
  /** Presigned URL validity. Short: a leaked URL is only briefly useful. */
  signatureTtlSeconds: 300,
} as const;

export const ADMIN_MEDIA_MIME_TYPES = {
  judge: ['image/jpeg', 'image/png', 'image/webp'] as const,
  sponsor: ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'] as const,
} as const;

export type SignedUpload = {
  uploadUrl: string;
  publicId: string;
  publicUrl: string;
  contentType: string;
  expiresAt: number;
};

function normalizeMimeType(mime: string | undefined | null): string {
  const cleaned = (mime ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (cleaned === 'image/jpg') return 'image/jpeg';
  return cleaned;
}

/**
 * Builds a presigned R2 PUT URL for one artist photo.
 *
 * Call ONLY after requireRole/requireAuth: this hands out write access to the
 * media bucket and must never be reachable by an anonymous caller.
 */
export function createSignedPhotoUpload(
  artistId: string,
  rawContentType = 'image/jpeg',
): SignedUpload {
  const contentType = normalizeMimeType(rawContentType);
  if (!(PHOTO_CONSTRAINTS.allowedMimeTypes as readonly string[]).includes(contentType)) {
    throw new Error('Unsupported image format. Use a JPG, PNG, or WebP.');
  }

  const config = getR2Config();
  const publicId = `artists/${artistId}/${randomUUID()}`;
  const now = new Date();
  const uploadUrl = createPresignedPutUrl({
    key: publicId,
    contentType,
    expiresInSeconds: PHOTO_CONSTRAINTS.signatureTtlSeconds,
    now,
    config,
  });

  return {
    uploadUrl,
    publicId,
    publicUrl: `${config.publicUrl}/${publicId}`,
    contentType,
    expiresAt: now.getTime() + PHOTO_CONSTRAINTS.signatureTtlSeconds * 1000,
  };
}

/** Builds a presigned R2 PUT URL for admin-managed judge or sponsor media. */
export function createSignedAdminMediaUpload(
  kind: 'judge' | 'sponsor',
  rawContentType = 'image/png',
): SignedUpload {
  const contentType = normalizeMimeType(rawContentType);
  const allowed: readonly string[] = ADMIN_MEDIA_MIME_TYPES[kind];
  if (!allowed.includes(contentType)) {
    throw new Error(
      kind === 'sponsor'
        ? 'Unsupported image format. Use a JPG, PNG, WebP, or SVG.'
        : 'Unsupported image format. Use a JPG, PNG, or WebP.',
    );
  }

  const config = getR2Config();
  const publicId = `content/${kind}s/${randomUUID()}`;
  const now = new Date();
  const uploadUrl = createPresignedPutUrl({
    key: publicId,
    contentType,
    expiresInSeconds: PHOTO_CONSTRAINTS.signatureTtlSeconds,
    now,
    config,
  });

  return {
    uploadUrl,
    publicId,
    publicUrl: `${config.publicUrl}/${publicId}`,
    contentType,
    expiresAt: now.getTime() + PHOTO_CONSTRAINTS.signatureTtlSeconds * 1000,
  };
}

/**
 * Named delivery variants kept for API compatibility across call sites.
 * R2 serves the stored object directly (Next/Image optimizes on demand).
 */
export const MEDIA_VARIANTS = {
  thumb: 'thumb',
  card: 'card',
  profile: 'profile',
  sponsorLogo: 'sponsorLogo',
  social: 'social',
} as const;

export type MediaVariant = keyof typeof MEDIA_VARIANTS;

/**
 * Rewrites legacy Cloudinary delivery URLs for migrated Canadian-star assets
 * (`artists/`, `content/`, `brand/`) onto the configured R2 public base URL.
 */
function rewriteLegacyCloudinaryUrl(value: string, r2Base: string | null): string {
  if (!r2Base) return value;
  try {
    const url = new URL(value);
    if (url.hostname !== 'res.cloudinary.com') return value;
    const match = decodeURIComponent(url.pathname).match(
      /\/image\/upload\/(?:[^/]+\/)*?((?:artists|content|brand)\/.+)$/,
    );
    if (!match?.[1]) return value;
    return `${r2Base}/${match[1].replace(/^\/+/, '')}`;
  } catch {
    return value;
  }
}

/** Builds a public delivery URL for a stored R2 object key. */
export function mediaUrl(publicId: string, variant: MediaVariant = 'card'): string {
  void variant;
  const r2Base = getR2PublicUrlBase();
  if (!r2Base) throw new Error('R2_PUBLIC_URL is not set');
  return `${r2Base}/${publicId.replace(/^\/+/, '')}`;
}

/**
 * Resolves a stored media value to a public URL.
 *
 * Accepts bare R2 object keys (e.g. `artists/<id>/<uuid>`), absolute URLs
 * (rewriting legacy Cloudinary Canadian-star URLs onto R2 automatically),
 * protocol-relative URLs, and root-relative paths.
 */
export function publicMediaUrl(
  value: string | null | undefined,
  variant: MediaVariant = 'card',
): string | null {
  void variant;
  if (!value) return null;
  const r2Base = getR2PublicUrlBase();
  if (value.startsWith('http://') || value.startsWith('https://')) {
    return rewriteLegacyCloudinaryUrl(value, r2Base);
  }
  if (value.startsWith('//') || value.startsWith('/')) {
    return value;
  }
  return r2Base ? `${r2Base}/${value.replace(/^\/+/, '')}` : null;
}

/**
 * Extracts a managed `content/(judges|sponsors)/...` key from a stored URL or
 * bare key so admin content updates can delete replaced objects from R2.
 */
export function extractManagedContentKey(value: string | null): string | null {
  if (!value) return null;
  if (/^content\/(?:judges|sponsors)\/[^/]+$/.test(value)) {
    return value;
  }
  const r2Base = getR2PublicUrlBase();
  if (!r2Base) return null;
  try {
    const url = new URL(value);
    const baseUrl = new URL(r2Base);
    if (url.origin !== baseUrl.origin) return null;
    const key = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (/^content\/(?:judges|sponsors)\/[^/]+$/.test(key)) {
      return key;
    }
    return null;
  } catch {
    return null;
  }
}

/** Permanently removes uploaded objects from Cloudflare R2. */
export async function deletePhotoAssets(publicIds: string[]): Promise<void> {
  if (!publicIds.length) return;
  const config = getR2Config();
  await Promise.all(
    [...new Set(publicIds)].map((key) => deleteR2Object(key.replace(/^\/+/, ''), config)),
  );
}
