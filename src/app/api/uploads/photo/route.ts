import { NextResponse } from 'next/server';
import { requireRoleOrThrow, AuthorizationError } from '@/lib/auth/guards';
import { getArtistIdForUser } from '@/server/queries/application';
import { createSignedPhotoUpload, PHOTO_CONSTRAINTS } from '@/lib/storage';
import { checkRateLimit } from '@/lib/rate-limit';

/**
 * Issues a presigned Cloudflare R2 PUT URL for one artist photo.
 *
 * This route hands out short-lived write access to the media bucket. It
 * authorizes first, rate limits, validates MIME type & size, and pins the
 * object key to the session artist's folder before signing.
 */
export async function POST(request: Request) {
  let user;
  try {
    user = await requireRoleOrThrow('artist');
  } catch (error) {
    if (error instanceof AuthorizationError) {
      return NextResponse.json(
        { error: 'Not authorized.' },
        { status: error.code === 'unauthenticated' ? 401 : 403 },
      );
    }
    throw error;
  }

  let limit;
  try {
    limit = await checkRateLimit('upload:user', user.id);
  } catch (error) {
    console.error('[upload] rate limit failed', error);
    return NextResponse.json(
      { error: 'Photo uploads are temporarily unavailable. Please try again later.' },
      { status: 503 },
    );
  }
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many uploads. Please wait and try again.' },
      { status: 429, headers: { 'Retry-After': String(limit.retryAfter) } },
    );
  }

  let contentType = 'image/jpeg';
  let sizeBytes: number | undefined;
  try {
    const body = (await request.json().catch(() => ({}))) as {
      contentType?: unknown;
      sizeBytes?: unknown;
    };
    if (typeof body.contentType === 'string' && body.contentType.trim()) {
      contentType = body.contentType.trim();
    }
    if (typeof body.sizeBytes === 'number' && Number.isFinite(body.sizeBytes)) {
      sizeBytes = body.sizeBytes;
    }
  } catch {
    // Allow empty body with default contentType
  }

  if (sizeBytes !== undefined && (sizeBytes <= 0 || sizeBytes > PHOTO_CONSTRAINTS.maxBytes)) {
    return NextResponse.json({ error: 'Photo must be 10MB or smaller.' }, { status: 400 });
  }

  const artistId = await getArtistIdForUser(user.id);
  if (!artistId) {
    return NextResponse.json(
      { error: 'Start your application before uploading a photo.' },
      { status: 409 },
    );
  }

  try {
    const signed = createSignedPhotoUpload(artistId, contentType);
    return NextResponse.json({
      ...signed,
      constraints: {
        maxBytes: PHOTO_CONSTRAINTS.maxBytes,
        allowedFormats: PHOTO_CONSTRAINTS.allowedFormats,
      },
    });
  } catch (error) {
    if (error instanceof Error && /Unsupported image format/i.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('[upload] signing failed', error);
    return NextResponse.json(
      { error: 'Photo uploads are not available right now. Please try again later.' },
      { status: 503 },
    );
  }
}
