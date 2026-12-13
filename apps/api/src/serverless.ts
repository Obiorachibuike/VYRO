/**
 * Serverless entrypoint (Vercel / AWS Lambda compatible).
 *
 * Why this exists: the web app proxies `/api/*` to the API, but that API was
 * never deployed anywhere. Users therefore got a connection error from a
 * rewrite pointing at a localhost that cannot exist in a serverless container.
 *
 * Constraints that shape this file:
 *  - Fastify is built once per warm container and reused; building it per
 *    request would open a database pool on every invocation.
 *  - The request body is read from the buffered form only. Streaming bodies are
 *    not supported by this adapter, and the API does not accept uploads.
 *  - Neither the database pool nor Redis is closed per request; the platform
 *    tears the container down.
 *  - `config` is validated at module scope so a bad environment fails at cold
 *    start with a clear message rather than on the first user request.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildApp, type BuiltApp } from './app.js';

type VercelRequest = IncomingMessage & { body?: unknown; url?: string; method?: string };
type VercelResponse = ServerResponse & {
  status(code: number): VercelResponse;
  json(body: unknown): void;
  send(body: unknown): void;
};

let cached: Promise<BuiltApp> | null = null;

/** Built once per container. A rejected build is not cached, so a fix can recover. */
function getApp(): Promise<BuiltApp> {
  if (!cached) {
    cached = buildApp(process.env).catch(error => {
      cached = null;
      throw error;
    });
  }
  return cached;
}

function normalizedBody(request: VercelRequest): unknown {
  const body = request.body;
  if (body === undefined || body === null || body === '') return undefined;
  if (typeof body === 'string') {
    try { return JSON.parse(body); } catch { return body; }
  }
  if (Buffer.isBuffer(body)) {
    try { return JSON.parse(body.toString('utf8')); } catch { return undefined; }
  }
  return body;
}

/**
 * Adapts a Node request/response pair onto Fastify's `inject`, which gives the
 * exact same routing, hooks, validation and error envelope as a long-running
 * server. The body is passed through inject rather than replayed as a stream.
 */
export default async function handler(request: VercelRequest, response: VercelResponse): Promise<void> {
  let built: BuiltApp;
  try {
    built = await getApp();
  } catch (error) {
    // Cold-start configuration failure: report the class of problem, not a stack.
    response.status(500).json({
      error: {
        code: 'SERVICE_MISCONFIGURED',
        message: 'The API could not start with the current environment.',
        operation: 'bootstrap',
        timestamp: new Date().toISOString(),
        referenceId: 'boot',
        recovery: 'An operator must check the API environment variables and redeploy.',
        details: { errorType: error instanceof Error ? error.name : 'UnknownError' },
      },
    });
    return;
  }

  const method = (request.method ?? 'GET').toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';

  // The function is mounted at `/api`, so the platform delivers `/api/health`
  // for a route declared as `/health`. Strip exactly one mount prefix; a mint
  // or path segment that merely starts with those letters is left alone.
  const rawUrl = request.url ?? '/';
  const url = rawUrl === '/api' || rawUrl.startsWith('/api/')
    ? (rawUrl.slice(4) || '/')
    : rawUrl;

  // Only forward headers that influence behaviour. Authorization and cookies are
  // included; hop-by-hop headers are not.
  const headers: Record<string, string> = {};
  for (const key of ['authorization', 'cookie', 'content-type', 'user-agent', 'x-forwarded-for', 'origin', 'accept']) {
    const value = request.headers[key];
    if (typeof value === 'string') headers[key] = value;
  }

  const injected = await built.app.inject({
    method: method as 'GET',
    url,
    headers,
    payload: hasBody ? (normalizedBody(request) as object | string | undefined) : undefined,
  });

  response.status(injected.statusCode);
  for (const [key, value] of Object.entries(injected.headers)) {
    if (value === undefined) continue;
    if (key === 'content-length' || key === 'transfer-encoding') continue;
    response.setHeader(key, value as string);
  }
  const text = injected.body;
  if (injected.headers['content-type']?.toString().includes('application/json')) {
    response.send(text);
  } else {
    response.send(text);
  }
}
