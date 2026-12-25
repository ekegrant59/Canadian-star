import { describe, expect, it } from 'vitest';
import { createPresignedPutUrl, encodeS3Key, type R2Config } from './r2';

const TEST_CONFIG: R2Config = {
  accountId: 'acc1234567890',
  bucket: 'canadian-star-media',
  accessKeyId: 'test-access-key',
  secretAccessKey: 'test-secret-key',
  publicUrl: 'https://pub-test.r2.dev',
};

describe('R2 SigV4 signing', () => {
  it('encodes S3 object keys preserving slashes', () => {
    expect(encodeS3Key('artists/abc-123/photo (1).jpg')).toBe(
      'artists/abc-123/photo%20%281%29.jpg',
    );
  });

  it('produces a deterministic presigned PUT URL with required SigV4 params', () => {
    const now = new Date('2026-12-25T12:00:00.000Z');
    const url = new URL(
      createPresignedPutUrl({
        key: 'artists/artist-1/photo-1',
        contentType: 'image/jpeg',
        expiresInSeconds: 300,
        now,
        config: TEST_CONFIG,
      }),
    );

    expect(url.origin).toBe('https://acc1234567890.r2.cloudflarestorage.com');
    expect(url.pathname).toBe('/canadian-star-media/artists/artist-1/photo-1');
    expect(url.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256');
    expect(url.searchParams.get('X-Amz-Credential')).toBe(
      'test-access-key/20261225/auto/s3/aws4_request',
    );
    expect(url.searchParams.get('X-Amz-Date')).toBe('20261225T120000Z');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[a-f0-9]{64}$/);
  });

  it('changes signature when contentType changes', () => {
    const now = new Date('2026-12-25T12:00:00.000Z');
    const jpegUrl = createPresignedPutUrl({
      key: 'artists/artist-1/photo-1',
      contentType: 'image/jpeg',
      expiresInSeconds: 300,
      now,
      config: TEST_CONFIG,
    });
    const pngUrl = createPresignedPutUrl({
      key: 'artists/artist-1/photo-1',
      contentType: 'image/png',
      expiresInSeconds: 300,
      now,
      config: TEST_CONFIG,
    });

    expect(new URL(jpegUrl).searchParams.get('X-Amz-Signature')).not.toBe(
      new URL(pngUrl).searchParams.get('X-Amz-Signature'),
    );
  });
});
