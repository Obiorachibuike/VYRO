/**
 * Browser API client.
 *
 * All calls are relative (`/api/...`); the Next server proxies them to the API
 * origin resolved in `lib/api-origin.ts`. No secret and no absolute backend URL
 * ever reaches the browser bundle.
 *
 * Design rules learned from the production failure this replaces:
 *  - A transport failure is reported as a transport failure. It must never be
 *    described as a transaction outcome, because a read that never left the
 *    browser says nothing about the chain.
 *  - Every request is bounded by a timeout and is cancellable.
 *  - Safe, idempotent reads retry with exponential backoff; writes never do.
 *  - The proxy target is never a hardcoded localhost in production; a misroute
 *    produces an explicit configuration error instead of a generic one.
 */

export type ApiError = {
  code: string;
  message: string;
  operation: string;
  timestamp: string;
  referenceId: string;
  recovery: string;
  details?: unknown;
};

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiError | null,
    readonly raw: string,
    readonly payload: unknown = null,
  ) {
    super(body?.message ?? 'The request could not be completed.');
    this.name = 'ApiRequestError';
  }
  get code(): string { return this.body?.code ?? 'NETWORK_ERROR'; }
  get referenceId(): string | null { return this.body?.referenceId ?? null; }
  get recovery(): string | null { return this.body?.recovery ?? null; }
  /** True when the request definitely did not reach any server. */
  get idempotentRetryable(): boolean {
    return this.code === 'API_UNREACHABLE' || this.code === 'API_TIMEOUT' || this.code === 'API_ABORTED';
  }
}

type TransportFailure = 'unreachable' | 'timeout' | 'aborted' | 'misconfigured';

const TRANSPORT_COPY: Record<TransportFailure, { code: string; message: string; recovery: string }> = {
  unreachable: {
    code: 'API_UNREACHABLE',
    message: 'The VYRO API could not be reached.',
    recovery: 'This is a connection problem between your browser and the VYRO server, not a trading result. Check your connection and retry.',
  },
  timeout: {
    code: 'API_TIMEOUT',
    message: 'The VYRO API did not respond in time.',
    recovery: 'The server may be under load. Retry in a moment; no action was taken on your behalf.',
  },
  aborted: {
    code: 'API_ABORTED',
    message: 'The request was cancelled.',
    recovery: 'Nothing was sent. Retry when ready.',
  },
  misconfigured: {
    code: 'API_MISCONFIGURED',
    message: 'The VYRO deployment cannot reach its API.',
    recovery: 'The server is misconfigured (its API origin is missing or points at localhost). An operator must set API_INTERNAL_URL and redeploy.',
  },
};

function transportError(kind: TransportFailure): ApiRequestError {
  const copy = TRANSPORT_COPY[kind];
  return new ApiRequestError(0, {
    code: copy.code,
    message: copy.message,
    operation: 'client.transport',
    timestamp: new Date().toISOString(),
    referenceId: 'client',
    recovery: copy.recovery,
    details: { transport: kind },
  }, '');
}

export type RequestOptions = {
  /** Milliseconds before the request is aborted. */
  timeoutMs?: number;
  /** Caller-provided signal (e.g. component unmount). */
  signal?: AbortSignal;
  /** Attempts for idempotent reads. Writes must leave this at 1. */
  retries?: number;
};

const DEFAULT_TIMEOUT_MS = 15_000;
const RETRYABLE_STATUS = new Set([502, 503, 504]);

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(transportError('aborted')); }, { once: true });
  });
}

function isMisconfiguration(response: Response): boolean {
  // The proxy answers with a plain-text 502/508 when its upstream is unreachable,
  // and the API's own JSON envelope always has an `error` body. A non-JSON 5xx is
  // therefore a proxy/config failure rather than an application decision.
  const type = response.headers.get('content-type') ?? '';
  return response.status >= 500 && !type.includes('application/json');
}

async function attempt<T>(path: string, init: RequestInit, timeoutMs: number, callerSignal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
  const onAbort = () => controller.abort(new DOMException('aborted', 'AbortError'));
  callerSignal?.addEventListener('abort', onAbort, { once: true });

  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...init,
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
      headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) },
    });
  } catch (error) {
    // Distinguish "never left the browser" from "aborted by the caller".
    if (callerSignal?.aborted) throw transportError('aborted');
    if (error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw transportError('timeout');
    }
    throw transportError('unreachable');
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onAbort);
  }

  const text = await response.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body */ }

  if (!response.ok) {
    if (isMisconfiguration(response)) throw transportError('misconfigured');
    const body = json !== null && typeof json === 'object' && 'error' in json ? (json as { error: ApiError }).error : null;
    throw new ApiRequestError(response.status, body, text, json);
  }
  return json as T;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, options: RequestOptions = {}): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal, retries = 0 } = options;
  const attempts = Math.max(1, retries);
  let lastError: unknown;

  for (let index = 0; index < attempts; index += 1) {
    try {
      return await attempt<T>(path, init, timeoutMs, signal);
    } catch (error) {
      lastError = error;
      const retryable = error instanceof ApiRequestError
        && (error.idempotentRetryable || RETRYABLE_STATUS.has(error.status));
      if (!retryable || index === attempts - 1) throw error;
      await sleep(Math.min(300 * 2 ** index, 2_000), signal);
    }
  }
  throw lastError;
}

export const api = {
  /** Reads are retried: they are idempotent and a transient failure is safe to repeat. */
  get: <T>(path: string, options: RequestOptions = {}) =>
    apiFetch<T>(path, { method: 'GET' }, { retries: 3, ...options }),
  /** Writes are never retried automatically. */
  post: <T>(path: string, body?: unknown, options: RequestOptions = {}) =>
    apiFetch<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }, options),
  del: <T>(path: string, options: RequestOptions = {}) => apiFetch<T>(path, { method: 'DELETE' }, options),
};

export type HealthStatus = { status: 'ok'; cluster: 'mainnet-beta'; version: string };
export type Readiness = { status: 'ready' | 'not_ready'; dependencies: { database: string; redis: string }; migrations: string };
export type Capabilities = {
  cluster: 'mainnet-beta';
  capabilities: Record<string, { enabled: boolean; flagSet: boolean; missingReleaseRequirements: string[]; blockedBy: string[] }>;
  readiness: { rpc: string; failures: string[] };
  generatedAt: string;
};
export type Session = { authenticated: boolean; wallet?: string; userId?: string };
export type Balance = { address: string; cluster: string; commitment: string; lamports: string; uiAmount: string; slot: string };
export type TokenSnapshot = { programs: { program: string; slot: string; unparsed: number; accounts: { address: string; mint: string; amount: string; decimals: number; state: string }[] }[] };
export type Changes = { m5Pct: string | null; h1Pct: string | null; h6Pct: string | null; h24Pct: string | null };
export type Volumes = { m5Usd: string | null; h1Usd: string | null; h6Usd: string | null; h24Usd: string | null };
export type TradeCounts = { buys: number; sells: number };

/**
 * A market observation. Optional-in-practice fields are declared required and
 * nullable, so the compiler forces every render path to handle "unknown" rather
 * than silently reading `undefined` as a number.
 */
export type MarketToken = {
  mint: string; name: string | null; symbol: string | null; imageUrl: string | null;
  priceUsd: string | null; priceChange24hPct: string | null;
  volume24hUsd: string | null; liquidityUsd: string | null; marketCapUsd: string | null; fdvUsd: string | null;
  holderCount: number | null;
  pairAddress: string | null; dexId: string | null;
  pairCreatedAt: string | null; pairAgeSeconds: number | null;
  changes: Changes; volumes: Volumes; txns24h: TradeCounts | null;
  observedAt: string; freshness: 'fresh' | 'stale' | 'unknown'; provider: string;
  rank?: number; tier?: string; ageDays?: number | null;
};
export type PortfolioPosition = {
  mint: string; program: string; rawAmount: string; decimals: number; uiAmount: string; name: string | null; symbol: string | null;
  valueStatus: 'valued' | 'unpriced' | 'stale' | 'metadata_unavailable';
  priceUsd?: string | null; valueUsd?: string | null; note?: string; priceObservedAt?: string; priceProvider?: string;
};
export type Portfolio = {
  wallet: string; cluster: string; slot: string | null; commitment: string;
  sol: { lamports: string; uiAmount: string; valueUsd: string | null; valueStatus: string };
  positions: PortfolioPosition[];
  totals: { valuedUsd: string; unvaluedPositions: number; tokenCount: number };
  freshness: { observedAt: string; slotLag: string | null; stale: boolean };
  limitations: string[];
};
export type RiskIndicator = { code: string; severity: 'info' | 'low' | 'medium' | 'high' | 'critical'; detail: string };
export type RiskAssessment = {
  mint: string; score: number; category: 'unknown' | 'low_information' | 'elevated' | 'high' | 'critical';
  indicators: RiskIndicator[]; limitations: string[]; analyzerVersion: string; analyzedAt: string; disclaimer: string;
};
export type TokenDetail = {
  cluster: string;
  mint: string;
  onChain: {
    program: string; decimals: number; supply: string; mintAuthority: string | null; freezeAuthority: string | null;
    extensions: string[]; metadata: { name: string; symbol: string; uri: string | null } | null; metadataVerified: boolean; observedSlot: string;
  } | null;
  market: MarketToken | null;
  risk: RiskAssessment;
  dataQuality: { onChainAvailable: boolean; marketAvailable: boolean; providerCount: number };
  retrievedAt: string;
};
export type SwapIntent = {
  id: string; status: string; wallet: string; inputMint: string; outputMint: string; amountIn: string; slippageBps: number;
  quote: { outAmount: string; minimumOutAmount: string; priceImpactPct: string; provider: string; observedAt: string; freshForSeconds: number } | null;
  review: { feePayer: string; signerKeys: string[]; instructionCount: number; programs: string[]; messageBytes: number; blockhash: string | null } | null;
  preparedTransaction: string | null;
  submittedSignature: string | null; confirmationStatus: string | null; failureCode: string | null; createdAt: string;
};
export type WatchlistEntry = { mint: string; addedAt: string; market: { symbol: string | null; name: string | null; priceUsd: string | null; liquidityUsd: string | null; priceChange24hPct: string | null; observedAt: string; provider: string; freshness: string } | null };
