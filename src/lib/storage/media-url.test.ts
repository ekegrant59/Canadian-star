import { afterEach, describe, expect, it, vi } from 'vitest';
import { publicMediaUrl } from './index';

describe('publicMediaUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns null for empty values', () => {
    expect(publicMediaUrl(null)).toBeNull();
    expect(publicMediaUrl('')).toBeNull();
  });

  it('passes through non-Cloudinary absolute URLs untouched', () => {
    const absolute = 'https://pub-test.r2.dev/content/sponsors/logo.png';
    vi.stubEnv('R2_PUBLIC_URL', 'https://pub-test.r2.dev');
    expect(publicMediaUrl(absolute, 'sponsorLogo')).toBe(absolute);
  });

  it('rewrites legacy Cloudinary URLs for migrated Canadian-star assets onto R2', () => {
    const legacy = 'https://res.cloudinary.com/dvk93z9vj/image/upload/v1/content/sponsors/logo.png';
    vi.stubEnv('R2_PUBLIC_URL', 'https://pub-test.r2.dev/');
    expect(publicMediaUrl(legacy, 'sponsorLogo')).toBe(
      'https://pub-test.r2.dev/content/sponsors/logo.png',
    );
  });

  it('passes through protocol-relative and root-relative paths untouched', () => {
    vi.stubEnv('R2_PUBLIC_URL', 'https://pub-test.r2.dev');
    expect(publicMediaUrl('//cdn.example.com/logo.png')).toBe('//cdn.example.com/logo.png');
    expect(publicMediaUrl('/images/logo.png')).toBe('/images/logo.png');
  });

  it('builds an R2 delivery URL for a bare object key', () => {
    vi.stubEnv('R2_PUBLIC_URL', 'https://pub-test.r2.dev/');
    expect(publicMediaUrl('content/sponsors/logo', 'sponsorLogo')).toBe(
      'https://pub-test.r2.dev/content/sponsors/logo',
    );
  });

  it('returns null for a bare key when R2_PUBLIC_URL is not configured', () => {
    vi.stubEnv('R2_PUBLIC_URL', '');
    expect(publicMediaUrl('content/sponsors/logo')).toBeNull();
  });
});
