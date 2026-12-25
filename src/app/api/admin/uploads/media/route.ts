import { NextResponse } from 'next/server';
import { requireRoleOrThrow, AuthorizationError } from '@/lib/auth/guards';
import { createSignedAdminMediaUpload } from '@/lib/storage';

const mediaKinds = ['judge', 'sponsor'] as const;
const MAX_ADMIN_MEDIA_BYTES = 5 * 1024 * 1024;

export async function POST(request: Request) {
  try {
    await requireRoleOrThrow('admin');
  } catch (error) {
    const status =
      error instanceof AuthorizationError && error.code === 'unauthenticated' ? 401 : 403;
    return NextResponse.json({ error: 'Not authorized to upload media.' }, { status });
  }

  let body: { kind?: unknown; contentType?: unknown; sizeBytes?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid upload request.' }, { status: 400 });
  }
  if (!mediaKinds.includes(body.kind as (typeof mediaKinds)[number])) {
    return NextResponse.json({ error: 'Choose a valid media type.' }, { status: 400 });
  }
  if (
    typeof body.sizeBytes === 'number' &&
    (!Number.isFinite(body.sizeBytes) ||
      body.sizeBytes <= 0 ||
      body.sizeBytes > MAX_ADMIN_MEDIA_BYTES)
  ) {
    return NextResponse.json({ error: 'Images must be 5MB or smaller.' }, { status: 400 });
  }

  const contentType =
    typeof body.contentType === 'string' && body.contentType.trim()
      ? body.contentType.trim()
      : 'image/png';

  try {
    const signed = createSignedAdminMediaUpload(
      body.kind as (typeof mediaKinds)[number],
      contentType,
    );
    return NextResponse.json(signed);
  } catch (error) {
    if (error instanceof Error && /Unsupported image format/i.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error('[admin upload] signing failed', error);
    return NextResponse.json({ error: 'Media uploads are not configured.' }, { status: 503 });
  }
}
