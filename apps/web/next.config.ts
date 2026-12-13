import type { NextConfig } from 'next';
import { resolveApiOrigin } from './lib/api-origin';

/**
 * `/api/*` is proxied to the API origin resolved by `lib/api-origin`.
 *
 * When the origin is misconfigured in production, the rewrite is deliberately
 * pointed at an unroutable `.invalid` host rather than localhost. The API client
 * detects the resulting non-JSON failure and reports `API_MISCONFIGURED`, which
 * names the actual problem instead of showing a generic network error.
 */
const resolved = resolveApiOrigin();
if (!resolved.ok) {
  // Visible in build/deploy logs; never includes a secret.
  console.error(`[vyro] API proxy misconfigured: ${resolved.reason}`);
}
const destination = resolved.ok ? resolved.origin : 'http://api-not-configured.invalid';

const config: NextConfig = {
  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [],
      // `fallback` runs only when no page or route handler matched, so the local
      // diagnostic endpoint and any future app-local route always take priority
      // over the proxy. A plain array behaves like `afterFiles`, which still let
      // `/api/*` swallow app routes under the same prefix.
      fallback: [{ source: '/api/:path*', destination: `${destination}/:path*` }],
    };
  },
  // Surface the failure reason at runtime too, for the status endpoint.
  env: {
    API_PROXY_STATUS: resolved.ok ? 'configured' : `misconfigured: ${resolved.reason}`,
  },
};
export default config;
