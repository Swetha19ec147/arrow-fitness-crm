import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const headers = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Browsers remember to use HTTPS only (ignored on http://localhost during development).
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  // Never shown inside another site (stops click-jacking).
  { key: 'X-Frame-Options', value: 'DENY' },
  // The app never needs these device features; blocking them limits what injected code could do.
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  // Monorepo: trace files from the repository root so @arrow/core is included in the standalone build.
  outputFileTracingRoot: join(dirname(fileURLToPath(import.meta.url)), '../..'),
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers }];
  },
};

export default nextConfig;
