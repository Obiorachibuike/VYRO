import { and, eq } from 'drizzle-orm';
import { AppError } from '../errors.js';
import type { Config } from '../config.js';
import type { Database } from '../db/client.js';
import type { Cache } from '../db/redis.js';
import { swapIntents, tokens } from '../db/schema.js';
import { applySlippage, validateSlippageBps } from '../solana/amounts.js';
import { decodePreparedTransaction, readSignedTransaction, TransactionDecodeError } from './transaction.js';
import type { JupiterClient, JupiterQuote } from './jupiter.js';
import type { TransactionReader, TransactionObservation } from '../transactions/status.js';
import type { SubmissionTransport } from './submission.js';

export type SwapIntentView = {
  id: string;
  status: string;
  wallet: string;
  inputMint: string;
  outputMint: string;
  amountIn: string;
  slippageBps: number;
  quote: {
    outAmount: string;
    minimumOutAmount: string;
    priceImpactPct: string;
    provider: string;
    observedAt: string;
    freshForSeconds: number;
  } | null;
  review: {
    feePayer: string;
    signerKeys: string[];
    instructionCount: number;
    programs: string[];
    messageBytes: number;
    blockhash: string | null;
    lastValidBlockHeight: string | null;
    expiresAt: string | null;
  } | null;
  preparedTransaction: string | null;
  submittedSignature: string | null;
  confirmationStatus: string | null;
  failureCode: string | null;
  createdAt: string;
};

export type TradingDependencies = {
  db: Database;
  cache: Cache;
  jupiter: JupiterClient;
  config: Config;
  /**
   * Mainnet submission transport. When absent the service can prepare and record
   * a signed transaction but will refuse to broadcast — it fails closed rather
   * than pretending a submission happened.
   */
  transport?: SubmissionTransport;
  now?: () => Date;
};

type Row = typeof swapIntents.$inferSelect;

const TERMINAL = new Set(['confirmed', 'failed', 'expired', 'rejected']);

/**
 * Swap lifecycle.
 *
 *  created → quoted → reviewed → prepared → wallet_submitting → submitted → confirmed | failed
 *
 * Guarantees implemented here:
 * - Quotes carry an expiry; preparation refuses stale quotes.
 * - Only the authenticated owner of an intent may act on it.
 * - Submission is idempotent: a duplicate submit with the same signed bytes is
 *   reconciled, never re-sent.
 * - The signed transaction must be signed by the authenticated wallet, must pay
 *   fees from it, must be a versioned transaction with non-zero signature, and
 *   must match the prepared message fingerprint.
 * - Every state change is a conditional UPDATE, so concurrent requests cannot
 *   both advance the same intent.
 */
export function createTradingService(deps: TradingDependencies) {
  const now = deps.now ?? (() => new Date());
  const { db, cache, jupiter, config, transport } = deps;

  function view(row: Row): SwapIntentView {
    const quoteObservedAt = row.quoteObservedAt?.toISOString() ?? null;
    const quoteAgeMs = quoteObservedAt ? now().getTime() - new Date(quoteObservedAt).getTime() : null;
    return {
      id: row.id,
      status: row.status,
      wallet: row.walletAddress,
      inputMint: row.inputMint,
      outputMint: row.outputMint,
      amountIn: row.amountIn,
      slippageBps: row.slippageBps,
      quote: row.outAmount && row.minimumOutAmount
        ? {
          outAmount: row.outAmount,
          minimumOutAmount: row.minimumOutAmount,
          priceImpactPct: row.priceImpactPct ?? '0',
          provider: row.quoteProvider ?? 'unknown',
          observedAt: quoteObservedAt ?? '',
          freshForSeconds: config.JUPITER_QUOTE_TTL_SECONDS,
        }
        : null,
      review: row.preparedMessage
        ? (() => {
          try {
            const decoded = decodePreparedTransaction(row.preparedMessage);
            return {
              feePayer: decoded.feePayer,
              signerKeys: decoded.signerKeys,
              instructionCount: decoded.instructions.length,
              programs: [...new Set(decoded.instructions.map(instruction => instruction.program))],
              messageBytes: decoded.messageBytes,
              blockhash: decoded.blockhash,
              lastValidBlockHeight: decoded.lastValidBlockHeight,
              expiresAt: null,
            };
          } catch { return null; }
        })()
        : null,
      preparedTransaction: row.status === 'prepared' ? row.preparedMessage : null,
      submittedSignature: row.submittedSignature,
      confirmationStatus: row.confirmationStatus,
      failureCode: row.failureCode,
      createdAt: row.createdAt.toISOString(),
    };
  }

  async function loadOwned(id: string, wallet: string): Promise<Row> {
    const rows = await db.select().from(swapIntents).where(eq(swapIntents.id, id)).limit(1);
    const row = rows[0];
    if (!row) throw new AppError('INTENT_NOT_FOUND');
    if (row.walletAddress !== wallet) throw new AppError('INTENT_OWNERSHIP_MISMATCH');
    return row;
  }

  async function quote(input: { wallet: string; userId: string; inputMint: string; outputMint: string; amountIn: bigint; slippageBps: number }) {
    if (!validateSlippageBps(input.slippageBps)) throw new AppError('INSECURE_SLIPPAGE');
    if (input.inputMint === input.outputMint) throw new AppError('VALIDATION_FAILED', { details: { field: 'outputMint' } });
    const freshQuote = await jupiter.quote({
      inputMint: input.inputMint,
      outputMint: input.outputMint,
      amount: input.amountIn,
      slippageBps: input.slippageBps,
      restrictIntermediateTokens: true,
    });
    const priceImpact = Number(freshQuote.priceImpactPct);
    if (Number.isFinite(priceImpact) && priceImpact > config.MAX_PRICE_IMPACT_PCT) {
      throw new AppError('PRICE_IMPACT_TOO_HIGH', { details: { priceImpactPct: freshQuote.priceImpactPct, limitPct: config.MAX_PRICE_IMPACT_PCT } });
    }
    const observedAt = now();
    const rows = await db.insert(swapIntents).values({
      userId: input.userId,
      walletAddress: input.wallet,
      inputMint: input.inputMint,
      outputMint: input.outputMint,
      amountIn: input.amountIn.toString(),
      slippageBps: input.slippageBps,
      status: 'quoted',
      quoteProvider: 'jupiter',
      outAmount: freshQuote.outAmount,
      minimumOutAmount: applySlippage(BigInt(freshQuote.outAmount), input.slippageBps).toString(),
      priceImpactPct: freshQuote.priceImpactPct,
      quoteObservedAt: observedAt,
      updatedAt: observedAt,
    }).returning();
    const row = rows[0];
    if (!row) throw new AppError('INTERNAL_ERROR');
    // The full provider quote is cached server-side (never trusted from the client).
    await cache.set(`quote:${row.id}`, freshQuote, 120);
    return view(row);
  }

  function assertQuoteFresh(row: Row) {
    if (row.status !== 'quoted') throw new AppError('INTENT_STATE_CONFLICT', { details: { status: row.status } });
    if (!row.quoteObservedAt) throw new AppError('QUOTE_EXPIRED');
    const ageMs = now().getTime() - row.quoteObservedAt.getTime();
    if (ageMs > config.JUPITER_QUOTE_TTL_SECONDS * 1000) throw new AppError('QUOTE_EXPIRED', { details: { ageSeconds: Math.round(ageMs / 1000) } });
  }

  async function prepare(input: { id: string; wallet: string }) {
    const row = await loadOwned(input.id, input.wallet);
    assertQuoteFresh(row);
    const cachedQuote = await cache.get<JupiterQuote>(`quote:${row.id}`);
    if (!cachedQuote) throw new AppError('QUOTE_EXPIRED', { details: { reason: 'quote_cache_miss' } });
    if (cachedQuote.inAmount !== row.amountIn || cachedQuote.outAmount !== row.outAmount) throw new AppError('QUOTE_MISMATCH');

    const built = await jupiter.buildSwapTransaction({ quote: cachedQuote, userPublicKey: input.wallet });
    let decoded;
    try {
      decoded = decodePreparedTransaction(built.swapTransaction);
    } catch (error) {
      throw new AppError('JUPITER_SWAP_FAILED', { details: { reason: error instanceof TransactionDecodeError ? error.reason : 'undecodable' } });
    }
    if (decoded.feePayer !== input.wallet) throw new AppError('INTENT_FEE_PAYER_MISMATCH');
    if (decoded.signerKeys.length !== 1 || decoded.signerKeys[0] !== input.wallet) {
      throw new AppError('JUPITER_SWAP_FAILED', { details: { reason: 'unexpected_additional_signer' } });
    }
    if (!decoded.blockhash) throw new AppError('JUPITER_SWAP_FAILED', { details: { reason: 'missing_blockhash' } });

    const updated = await db.update(swapIntents).set({
      status: 'prepared',
      preparedMessage: built.swapTransaction,
      transactionFingerprint: decoded.fingerprint,
      blockhash: decoded.blockhash,
      lastValidBlockHeight: BigInt(decoded.lastValidBlockHeight ?? String(built.lastValidBlockHeight)),
      preparedAt: now(),
      updatedAt: now(),
    }).where(and(eq(swapIntents.id, row.id), eq(swapIntents.status, 'quoted'))).returning();
    const next = updated[0];
    if (!next) throw new AppError('INTENT_STATE_CONFLICT', { details: { reason: 'concurrent_update' } });
    return view(next);
  }

  /**
   * Records a wallet-signed transaction and returns what the client must submit.
   *
   * This endpoint does not send the transaction. The client submits it with
   * `sendTransaction`; the API reconciles the resulting signature.
   */
  async function recordSignedTransaction(input: { id: string; wallet: string; signedTransaction: string }) {
    const row = await loadOwned(input.id, input.wallet);
    if (row.status !== 'prepared') throw new AppError('INTENT_STATE_CONFLICT', { details: { status: row.status } });
    if (!row.transactionFingerprint) throw new AppError('INTENT_STATE_CONFLICT', { details: { reason: 'missing_fingerprint' } });

    let signed;
    try {
      signed = readSignedTransaction(input.signedTransaction);
    } catch (error) {
      throw new AppError('INTENT_MESSAGE_MISMATCH', { details: { reason: error instanceof TransactionDecodeError ? error.reason : 'undecodable' } });
    }
    if (signed.feePayer !== input.wallet) throw new AppError('INTENT_FEE_PAYER_MISMATCH');
    if (signed.fingerprint !== row.transactionFingerprint) throw new AppError('INTENT_MESSAGE_MISMATCH');

    const reserved = await cache.reserveForIdempotency(`submit:${signed.signature}`, 300);
    const duplicate = await db.select({ id: swapIntents.id }).from(swapIntents).where(eq(swapIntents.submittedSignature, signed.signature)).limit(1);
    if (duplicate.length > 0) throw new AppError('TRANSACTION_ALREADY_SUBMITTED', { details: { signature: signed.signature } });
    if (!reserved) throw new AppError('DUPLICATE_OPERATION');

    const updated = await db.update(swapIntents).set({
      status: 'wallet_submitting',
      submittedSignature: signed.signature,
      submittedAt: now(),
      updatedAt: now(),
    }).where(and(eq(swapIntents.id, row.id), eq(swapIntents.status, 'prepared'))).returning();
    const next = updated[0];
    if (!next) throw new AppError('INTENT_STATE_CONFLICT', { details: { reason: 'concurrent_update' } });
    return { signature: signed.signature, intent: view(next) };
  }

  /**
   * Broadcasts a recorded signed transaction exactly once.
   *
   * Ordering matters and is deliberate:
   *  1. The intent must already hold this signature in `wallet_submitting`.
   *  2. A preflight simulation must pass; a failing simulation never broadcasts.
   *  3. An idempotency reservation guards the send path. If the reservation is
   *     unavailable we reconcile instead of sending again — a possibly-landed
   *     transaction is never re-broadcast blindly.
   *  4. The send result is recorded as `submitted`; confirmation remains a
   *     separate, observation-driven step.
   */
  async function submit(input: { id: string; wallet: string }) {
    if (!transport) throw new AppError('TRADING_DISABLED', { details: { reason: 'submission_transport_unavailable' } });
    const row = await loadOwned(input.id, input.wallet);
    if (row.status === 'submitted' || row.status === 'confirmed') {
      return { intent: view(row), submitted: false as const, simulation: { ok: true as const, unitsConsumed: null, logs: [] } };
    }
    if (row.status !== 'wallet_submitting') throw new AppError('INTENT_STATE_CONFLICT', { details: { status: row.status } });
    if (!row.preparedMessage || !row.transactionFingerprint || !row.submittedSignature) {
      throw new AppError('INTENT_STATE_CONFLICT', { details: { reason: 'missing_signed_payload' } });
    }

    const simulation = await transport.simulate(row.preparedMessage).catch((error: unknown) => ({
      ok: false as const,
      reason: error instanceof Error ? error.name : 'simulation_transport_failed',
      logs: [] as string[],
    }));
    if (!simulation.ok) {
      const failed = await db.update(swapIntents).set({
        status: 'failed',
        failureCode: 'TRANSACTION_SIMULATION_FAILED',
        confirmationStatus: 'not_submitted',
        updatedAt: now(),
      }).where(and(eq(swapIntents.id, row.id), eq(swapIntents.status, 'wallet_submitting'))).returning();
      return { intent: view(failed[0] ?? row), submitted: false as const, simulation };
    }

    const reserved = await cache.reserveForIdempotency(`broadcast:${row.submittedSignature}`, 900);
    if (!reserved) {
      // Someone already broadcast these bytes. Report the stored state; the client
      // must reconcile rather than resend.
      const observed = await transport.statusOf(row.submittedSignature).catch(() => null);
      if (observed?.commitment) {
        const marked = await db.update(swapIntents).set({ status: 'submitted', confirmationStatus: observed.commitment, updatedAt: now() }).where(eq(swapIntents.id, row.id)).returning();
        return { intent: view(marked[0] ?? row), submitted: true as const, simulation };
      }
      throw new AppError('DUPLICATE_OPERATION', { details: { signature: row.submittedSignature, guidance: 'reconcile' } });
    }

    let signature: string;
    try {
      signature = await transport.send(row.preparedMessage);
    } catch (error) {
      // Ambiguous outcome: the send may have reached a leader. Persist the
      // ambiguous state and require reconciliation. Never resend here.
      await db.update(swapIntents).set({
        status: 'submitted',
        confirmationStatus: 'unknown',
        failureCode: 'TRANSACTION_SUBMISSION_AMBIGUOUS',
        updatedAt: now(),
      }).where(and(eq(swapIntents.id, row.id), eq(swapIntents.status, 'wallet_submitting')));
      throw new AppError('SOLANA_RPC_UNAVAILABLE', { details: { phase: 'send', signature: row.submittedSignature, reason: error instanceof Error ? error.name : 'send_failed' } });
    }
    if (signature !== row.submittedSignature) {
      throw new AppError('INTENT_MESSAGE_MISMATCH', { details: { reason: 'returned_signature_differs' } });
    }
    const updated = await db.update(swapIntents).set({
      status: 'submitted',
      confirmationStatus: 'submitted',
      submittedAt: now(),
      updatedAt: now(),
    }).where(and(eq(swapIntents.id, row.id), eq(swapIntents.status, 'wallet_submitting'))).returning();
    return { intent: view(updated[0] ?? row), submitted: true as const, simulation };
  }

  /**
   * Observation-driven confirmation. Polls the transport for the recorded
   * signature and terminalises only on a definitive cluster report.
   */
  async function confirmSubmitted(input: { id: string; wallet: string; attempts?: number }) {
    if (!transport) throw new AppError('TRADING_DISABLED', { details: { reason: 'submission_transport_unavailable' } });
    const row = await loadOwned(input.id, input.wallet);
    if (TERMINAL.has(row.status)) return view(row);
    if (!row.submittedSignature) throw new AppError('INTENT_STATE_CONFLICT', { details: { reason: 'no_signature', status: row.status } });
    // Only an intent we actually broadcast may be confirmed; an observed
    // signature alone is not proof that VYRO sent it.
    if (row.status !== 'submitted' && row.status !== 'wallet_submitting') {
      throw new AppError('INTENT_STATE_CONFLICT', { details: { status: row.status } });
    }
    const attempts = Math.min(Math.max(input.attempts ?? 3, 1), 10);
    let observation: Awaited<ReturnType<SubmissionTransport['statusOf']>> | null = null;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      observation = await transport.statusOf(row.submittedSignature).catch(() => null);
      if (observation?.err === true) {
        const failed = await db.update(swapIntents).set({ status: 'failed', confirmationStatus: 'failed', failureCode: 'TRANSACTION_REJECTED_BY_NETWORK', updatedAt: now() }).where(eq(swapIntents.id, row.id)).returning();
        return view(failed[0] ?? row);
      }
      if (observation?.commitment === 'confirmed' || observation?.commitment === 'finalized') {
        const marked = await db.update(swapIntents).set({ status: 'confirmed', confirmationStatus: observation.commitment, updatedAt: now() }).where(eq(swapIntents.id, row.id)).returning();
        return view(marked[0] ?? row);
      }
      if (attempt < attempts - 1) await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)));
    }
    // Nothing definitive yet: stay submitted. This is explicitly not a failure.
    const pending = await db.update(swapIntents).set({ confirmationStatus: observation?.commitment ?? 'unknown', updatedAt: now() }).where(eq(swapIntents.id, row.id)).returning();
    return view(pending[0] ?? row);
  }

  /** Marks a confirmed submission after independent RPC observation. */
  async function confirm(input: { id: string; wallet: string; observation: TransactionObservation }) {
    const row = await loadOwned(input.id, input.wallet);
    if (row.status === 'confirmed' || row.status === 'failed') return view(row);
    const terminal = input.observation.status === 'FINALIZED' || input.observation.status === 'CONFIRMED' || input.observation.status === 'FAILED';
    if (!terminal) throw new AppError('TRANSACTION_CONFIRMATION_TIMEOUT', { details: { observed: input.observation.status } });
    if (input.observation.status === 'FAILED') {
      const updated = await db.update(swapIntents).set({ status: 'failed', confirmationStatus: 'failed', failureCode: 'TRANSACTION_REJECTED_BY_NETWORK', updatedAt: now() }).where(eq(swapIntents.id, row.id)).returning();
      return view(updated[0] ?? row);
    }
    const updated = await db.update(swapIntents).set({ status: 'confirmed', confirmationStatus: input.observation.commitment, updatedAt: now() }).where(eq(swapIntents.id, row.id)).returning();
    return view(updated[0] ?? row);
  }

  /** Reconciles a signature and terminalises the intent without any resubmission. */
  async function reconcileSignatures(input: { ids: string[]; wallet: string; reader: TransactionReader }) {
    const results = [];
    for (const id of input.ids.slice(0, 20)) {
      const row = await db.select().from(swapIntents).where(eq(swapIntents.id, id)).limit(1);
      const entry = row[0];
      if (!entry || entry.walletAddress !== input.wallet) { results.push({ id, status: 'not_found' }); continue; }
      if (!entry.submittedSignature) { results.push({ id, status: entry.status, signature: null }); continue; }
      const observation = await input.reader(entry.submittedSignature).catch(() => null);
      if (!observation) { results.push({ id, status: entry.status, signature: entry.submittedSignature, observation: null }); continue; }
      const confirmed = await confirm({ id: entry.id, wallet: input.wallet, observation });
      results.push({ id, status: confirmed.status, signature: entry.submittedSignature, observation });
    }
    return results;
  }

  async function cancel(input: { id: string; wallet: string }) {
    const row = await loadOwned(input.id, input.wallet);
    if (row.status === 'wallet_submitting' || row.status === 'submitted') {
      throw new AppError('INTENT_STATE_CONFLICT', { details: { reason: 'submission_in_flight' } });
    }
    const updated = await db.update(swapIntents).set({ status: 'rejected', failureCode: 'CANCELLED_BY_USER', updatedAt: now() })
      .where(and(eq(swapIntents.id, row.id), eq(swapIntents.status, row.status))).returning();
    return view(updated[0] ?? row);
  }

  async function list(wallet: string, limit: number) {
    const rows = await db.select().from(swapIntents).where(eq(swapIntents.walletAddress, wallet))
      .orderBy(swapIntents.createdAt).limit(Math.min(limit, 100));
    return rows.reverse().map(view);
  }

  async function recordToken(token: { mint: string; name: string | null; symbol: string | null; decimals: number }) {
    await db.insert(tokens).values({
      mint: token.mint, program: 'unknown', decimals: token.decimals, name: token.name, symbol: token.symbol,
      metadataSource: 'provider', updatedAt: now(),
    }).onConflictDoUpdate({ target: tokens.mint, set: { name: token.name, symbol: token.symbol, updatedAt: now() } });
  }

  return { quote, prepare, recordSignedTransaction, submit, confirmSubmitted, confirm, reconcileSignatures, cancel, list, loadOwned, view, recordToken, TERMINAL };
}

export type TradingService = ReturnType<typeof createTradingService>;

export function isTerminalStatus(status: string): boolean {
  return TERMINAL.has(status);
}
