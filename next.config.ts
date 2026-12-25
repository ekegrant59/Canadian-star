import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Allow phones and tablets on the local network to load dev-only HMR and
  // JavaScript resources. Without this, the HTML renders but the page never
  // hydrates, so interactive controls fall back to native browser behavior.
  allowedDevOrigins: ['192.168.1.4', 'http://192.168.1.4:3000'],

  // Required for the Docker image on Coolify. Produces .next/standalone.
  output: 'standalone',

  // Pin the workspace root. Without this, Turbopack walks up looking for a
  // lockfile and can pick one outside the repo, which changes what gets traced
  // into the standalone output.
  turbopack: {
    root: __dirname,
  },

  // Next 16 caching is opt-in. Enabled deliberately in Phase 1, per the
  // implementation plan: the read-heavy public pages in Phase 4 (artist
  // directory, profiles) are exactly what this is for, and switching it on
  // later surfaces build errors for every uncached read outside <Suspense>.
  cacheComponents: true,

  // Do not leak the framework version to every response.
  poweredByHeader: false,

  // Trailing slashes off keeps canonical URLs unambiguous for SEO.
  trailingSlash: false,

  images: {
    // Media is delivered from Cloudflare R2. Scoped strictly to the configured
    // R2_PUBLIC_URL origin so the image optimizer cannot be abused as an open proxy.
    remotePatterns: [
      ...(() => {
        const raw = process.env.R2_PUBLIC_URL?.trim();
        if (!raw) return [];
        try {
          const parsed = new URL(raw);
          return [
            {
              protocol: 'https' as const,
              hostname: parsed.hostname,
              pathname: '/**',
            },
          ];
        } catch {
          return [];
        }
      })(),
      {
        protocol: 'https' as const,
        hostname: 'images.unsplash.com',
      },
    ],
    formats: ['image/avif', 'image/webp'],
    // R2 object keys are immutable UUIDs, so optimized AVIF/WebP variants can
    // stay cached for 31 days instead of re-fetching from R2 every 60 seconds.
    minimumCacheTTL: 2678400,
  },

  typescript: {
    // Never ship a build that does not typecheck.
    ignoreBuildErrors: false,
  },
};

export default nextConfig;
