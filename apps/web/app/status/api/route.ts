import { NextResponse } from 'next/server';
import { resolveApiOrigin } from '../../../lib/api-origin';

/**
 * Deployment self-diagnosis for the API proxy, served at /status/api.
 *
 * Deliberately NOT under /api: that prefix belongs to the proxy rewrite, and
 * placing a route there made the rewrite compete with the route handler.
 *
 * Answers, without leaking secrets: where is the proxy pointed, is that origin
 * reachable from the server, and what does the API's own health say. This is the
 * endpoint an operator opens when users report a connection error.
 */
export const dynamic = 'force-dynamic';

type Probe = { ok: boolean; status: number | null; detail: string; latencyMs: number | null };

async function probe(url: string): Promise<Probe> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store', headers: { accept: 'application/json' } });
    const latencyMs = Date.now() - started;
    const text = await response.text();
    let detail = '';
    try {
      const json = JSON.parse(text) as { status?: string; cluster?: string; version?: string; error?: { code?: string } };
      detail = json.error?.code ?? [json.status, json.cluster, json.version].filter(Boolean).join(' · ') ?? '';
    } catch {
      detail = text.slice(0, 120);
    }
    return { ok: response.ok, status: response.status, detail, latencyMs };
  } catch (error) {
    return {
      ok: false,
      status: null,
      detail: error instanceof Error ? error.name : 'probe_failed',
      latencyMs: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  const resolved = resolveApiOrigin();
  if (!resolved.ok) {
    return NextResponse.json({
      apiProxy: 'misconfigured',
      reason: resolved.reason,
      health: null,
      readiness: null,
      hint: 'Set API_INTERNAL_URL to the deployed API origin (https, not localhost) and redeploy the web project.',
    }, { status: 503 });
  }

  const [health, readiness] = await Promise.all([
    probe(`${resolved.origin}/health`),
    probe(`${resolved.origin}/ready`),
  ]);

  return NextResponse.json({
    apiProxy: health.ok ? 'reachable' : 'unreachable',
    // The origin itself is deployment metadata, not a secret. Tokens and query
    // strings are never included because only origin+pathname is kept upstream.
    upstreamHost: new URL(resolved.origin).host,
    health,
    readiness,
    checkedAt: new Date().toISOString(),
  }, { status: health.ok ? 200 : 503 });
}
