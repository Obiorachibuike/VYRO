/**
 * Browser API client.
 *
 * All calls are relative (`/api/...`) so the Next.js rewrite proxies them to the
 * deployed Fastify API. No secret and no absolute backend URL ever reaches the
 * browser bundle.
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
  constructor(readonly status: number, readonly body: ApiError | null, readonly raw: string, readonly payload: unknown = null) {
    super(body?.message ?? 'The request could not be completed.');
    this.name = 'ApiRequestError';
  }
  get code(): string { return this.body?.code ?? 'NETWORK_ERROR'; }
  get referenceId(): string | null { return this.body?.referenceId ?? null; }
  get recovery(): string | null { return this.body?.recovery ?? null; }
}

function networkError(): ApiRequestError {
  return new ApiRequestError(0, {
    code: 'API_UNREACHABLE',
    message: 'The VYRO API could not be reached.',
    operation: 'client.transport',
    timestamp: new Date().toISOString(),
    referenceId: 'client',
    recovery: 'Check the API deployment and connection, then retry. Nothing was submitted on-chain.',
  }, '');
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      ...init,
      credentials: 'include',
      cache: 'no-store',
      headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) },
    });
  } catch {
    throw networkError();
  }
  const text = await response.text();
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
  if (!response.ok) {
    const body = json !== null && typeof json === 'object' && 'error' in json ? (json as { error: ApiError }).error : null;
    throw new ApiRequestError(response.status, body, text, json);
  }
  return json as T;
}

export const api = {
  get: <T>(path: string) => apiFetch<T>(path),
  post: <T>(path: string, body?: unknown) => apiFetch<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  del: <T>(path: string) => apiFetch<T>(path, { method: 'DELETE' }),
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
export type MarketToken = {
  mint: string; name: string | null; symbol: string | null; priceUsd: string | null; priceChange24hPct: string | null;
  volume24hUsd: string | null; liquidityUsd: string | null; marketCapUsd: string | null; holderCount: number | null;
  pairAddress: string | null; dexId: string | null; observedAt: string; freshness: 'fresh' | 'stale' | 'unknown'; provider: string;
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
