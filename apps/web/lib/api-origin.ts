/**
 * Resolves the API origin the Next server proxies `/api/*` to.
 *
 * The previous implementation fell back to `http://127.0.0.1:4000`, which is
 * guaranteed to fail on a serverless platform: the web app's own container has
 * nothing listening on that port, so every request produced a connection error
 * that surfaced to users as a generic `NETWORK_ERROR`.
 *
 * Rules:
 *  - `API_INTERNAL_URL` wins when it is set to an absolute http(s) URL.
 *  - In production a localhost/loopback origin is never used: it is a
 *    misconfiguration, so the value is rejected and requests fail with an
 *    explicit diagnostic instead of a misleading connection error.
 *  - Development keeps the localhost default for convenience.
 */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

export type ApiOrigin =
  | { ok: true; origin: string }
  | { ok: false; reason: string };

function parseAbsolute(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export function resolveApiOrigin(env: { API_INTERNAL_URL?: string; NODE_ENV?: string } = process.env): ApiOrigin {
  const isProduction = env.NODE_ENV === 'production';
  const configured = env.API_INTERNAL_URL?.trim();

  if (!configured) {
    if (isProduction) {
      return { ok: false, reason: 'API_INTERNAL_URL is not set. The web deployment cannot locate its API.' };
    }
    return { ok: true, origin: 'http://127.0.0.1:4000' };
  }

  const parsed = parseAbsolute(configured);
  if (!parsed) {
    return { ok: false, reason: 'API_INTERNAL_URL must be an absolute http(s) URL.' };
  }
  if (isProduction && LOOPBACK.has(parsed.hostname)) {
    return {
      ok: false,
      reason: `API_INTERNAL_URL points at ${parsed.hostname}, which cannot serve requests from a deployed web instance.`,
    };
  }
  // Trim a trailing slash so `${origin}${path}` never produces a double slash.
  return { ok: true, origin: `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}` };
}
