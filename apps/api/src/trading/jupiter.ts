import { z } from 'zod';
import { AppError } from '../errors.js';

/**
 * Jupiter Swap API client.
 *
 * Request/response shapes mirror the official `@jup-ag/api` generated client,
 * but requests are issued with our own `fetch` so timeouts are enforced and
 * upstream URLs (which may contain API keys) are never logged.
 */
export const quoteSchema = z.object({
  inputMint: z.string(),
  inAmount: z.string().regex(/^\d+$/),
  outputMint: z.string(),
  outAmount: z.string().regex(/^\d+$/),
  otherAmountThreshold: z.string().regex(/^\d+$/),
  swapMode: z.string(),
  slippageBps: z.number().int(),
  priceImpactPct: z.string(),
  routePlan: z.array(z.object({ swapInfo: z.object({ label: z.string().optional() }).passthrough(), percent: z.number().optional() }).passthrough()).optional(),
});

export type JupiterQuote = z.infer<typeof quoteSchema>;

export type QuoteRequest = {
  inputMint: string;
  outputMint: string;
  amount: bigint;
  slippageBps: number;
  restrictIntermediateTokens?: boolean;
};

export type SwapBuildResult = {
  /** Base64 unsigned versioned transaction. Never logged or stored verbatim. */
  swapTransaction: string;
  lastValidBlockHeight: number;
  prioritizationFeeLamports: number | null;
};

export type JupiterClientOptions = {
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
};

export type JupiterClient = {
  quote(request: QuoteRequest): Promise<JupiterQuote>;
  buildSwapTransaction(input: { quote: JupiterQuote; userPublicKey: string; priorityLevel?: string }): Promise<SwapBuildResult>;
};

const swapResponseSchema = z.object({
  swapTransaction: z.string().min(32),
  lastValidBlockHeight: z.number().int().nonnegative(),
  prioritizationFeeLamports: z.number().optional(),
});

export function createJupiterClient(options: JupiterClientOptions): JupiterClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const base = options.baseUrl.replace(/\/$/, '');
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' };
  if (options.apiKey) headers['x-api-key'] = options.apiKey;

  async function call(path: string, init: RequestInit, errorCode: 'JUPITER_QUOTE_FAILED' | 'JUPITER_SWAP_FAILED'): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(`${base}${path}`, { ...init, headers, signal: controller.signal });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        const hint = text.slice(0, 180).replace(/[^\w :.,%$-]/g, '');
        throw new AppError(errorCode, { details: { providerStatus: response.status, hint } });
      }
      return await response.json();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(errorCode, { cause: error });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async quote(request) {
      if (request.amount <= 0n) throw new AppError('VALIDATION_FAILED', { details: { field: 'amount' } });
      const params = new URLSearchParams({
        inputMint: request.inputMint,
        outputMint: request.outputMint,
        amount: request.amount.toString(),
        slippageBps: String(request.slippageBps),
        swapMode: 'ExactIn',
        onlyDirectRoutes: 'false',
        restrictIntermediateTokens: request.restrictIntermediateTokens === true ? 'true' : 'false',
      });
      const raw = await call(`/quote?${params.toString()}`, { method: 'GET' }, 'JUPITER_QUOTE_FAILED');
      const parsed = quoteSchema.safeParse(raw);
      if (!parsed.success) throw new AppError('JUPITER_QUOTE_FAILED', { details: { reason: 'malformed_quote' } });
      const quote = parsed.data;
      if (quote.inputMint !== request.inputMint || quote.outputMint !== request.outputMint) {
        throw new AppError('JUPITER_QUOTE_FAILED', { details: { reason: 'quote_mint_mismatch' } });
      }
      if (quote.inAmount !== request.amount.toString()) {
        throw new AppError('JUPITER_QUOTE_FAILED', { details: { reason: 'quote_amount_mismatch' } });
      }
      // The provider's own minimum-out must be at least what our slippage
      // constraint implies, otherwise displayed protection is weaker than promised.
      const expectedMin = (BigInt(quote.outAmount) * BigInt(10_000 - request.slippageBps)) / 10_000n;
      const threshold = BigInt(quote.otherAmountThreshold);
      if (threshold > BigInt(quote.outAmount) || threshold < expectedMin) {
        throw new AppError('JUPITER_QUOTE_FAILED', { details: { reason: 'slippage_protection_mismatch' } });
      }
      return quote;
    },
    async buildSwapTransaction(input) {
      const body = {
        quoteResponse: input.quote,
        userPublicKey: input.userPublicKey,
        wrapAndUnwrapSol: true,
        dynamicComputeUnitLimit: true,
        // Priority fees are bounded server-side: never unlimited spend.
        prioritizationFeeLamports: {
          priorityLevelWithMaxLamports: { priorityLevel: input.priorityLevel ?? 'high', maxLamports: 5_000_000 },
        },
      };
      const raw = await call('/swap', { method: 'POST', body: JSON.stringify(body) }, 'JUPITER_SWAP_FAILED');
      const parsed = swapResponseSchema.safeParse(raw);
      if (!parsed.success) throw new AppError('JUPITER_SWAP_FAILED', { details: { reason: 'malformed_swap_response' } });
      return {
        swapTransaction: parsed.data.swapTransaction,
        lastValidBlockHeight: parsed.data.lastValidBlockHeight,
        prioritizationFeeLamports: parsed.data.prioritizationFeeLamports ?? null,
      };
    },
  };
}
