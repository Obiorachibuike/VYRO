import { z } from 'zod';
import type { AppContext } from '../app.js';
import { AppError } from '../errors.js';
import { requireUser } from '../http/context.js';
import { capabilityState } from '../release/controls.js';
import { validateAddress } from '../wallet/balance.js';
import { parseRawAmount } from '../solana/amounts.js';
import { address } from '@solana/kit';

const quoteBody = z.object({
  inputMint: z.string().min(32).max(44),
  outputMint: z.string().min(32).max(44),
  amountIn: z.string().regex(/^\d+$/, 'amountIn must be an integer string'),
  slippageBps: z.number().int().min(1).max(3000),
  idempotencyKey: z.string().min(8).max(120).optional(),
});

const signedBody = z.object({
  signedTransaction: z.string().min(64).max(4096),
});

/**
 * Trading surface.
 *
 * Every route re-evaluates the trading capability gate per request. Even with
 * `MAINNET_TRADING_ENABLED=true` the capability stays closed while the release
 * manifest is incomplete, so this module cannot become a live trading surface by
 * configuration accident alone.
 */
export function registerTradingRoutes(context: AppContext): void {
  const { app, env, health, trading, audit } = context;

  async function assertTradingOpen() {
    const readiness = await health.tradingReadiness();
    const state = capabilityState('trading', env, { ready: readiness.ready && readiness.rpc === 'verified' });
    if (!state.flagSet) throw new AppError('TRADING_DISABLED');
    if (state.missing.length > 0) {
      throw new AppError('TRADING_DISABLED', { details: { missingReleaseRequirements: state.missing } });
    }
    if (!readiness.ready) throw new AppError('TRADING_NOT_READY', { details: { failures: readiness.failures } });
  }

  app.post('/v1/trading/quote', async (request) => {
    const user = requireUser(request);
    await assertTradingOpen();
    const body = quoteBody.parse(request.body ?? {});
    for (const mint of [body.inputMint, body.outputMint]) {
      try { address(mint); } catch { throw new AppError('TOKEN_MINT_INVALID'); }
    }
    const amount = parseRawAmount(body.amountIn);
    const intent = await trading.quote({
      wallet: user.wallet,
      userId: user.userId,
      inputMint: body.inputMint,
      outputMint: body.outputMint,
      amountIn: amount,
      slippageBps: body.slippageBps,
    });
    await audit.record({ actor: { type: 'user', id: user.userId }, action: 'trading.quote', target: intent.id, outcome: 'success' });
    return intent;
  });

  app.get<{ Params: { id: string } }>('/v1/trading/intents/:id', async (request) => {
    const user = requireUser(request);
    const row = await trading.loadOwned(request.params.id, user.wallet);
    return trading.view(row);
  });

  app.get('/v1/trading/intents', async (request) => {
    const user = requireUser(request);
    const limit = Number((request.query as { limit?: string })?.limit ?? 25) || 25;
    return { wallet: user.wallet, cluster: 'mainnet-beta', intents: await trading.list(user.wallet, limit) };
  });

  app.post<{ Params: { id: string } }>('/v1/trading/intents/:id/prepare', async (request) => {
    const user = requireUser(request);
    await assertTradingOpen();
    const result = await trading.prepare({ id: request.params.id, wallet: user.wallet });
    await audit.record({ actor: { type: 'user', id: user.userId }, action: 'trading.prepare', target: request.params.id, outcome: 'success' });
    return result;
  });

  /**
   * Registers the wallet-signed transaction.
   *
   * Registration verifies that the signed bytes derive from exactly the message
   * VYRO prepared (fingerprint equality, fee payer, signature). It does not
   * broadcast: the next explicit step (`/submit`) is the only place a
   * transaction can reach the network, and it is idempotency-guarded.
   */
  app.post<{ Params: { id: string } }>('/v1/trading/intents/:id/signed', async (request) => {
    const user = requireUser(request);
    await assertTradingOpen();
    const body = signedBody.parse(request.body ?? {});
    const result = await trading.recordSignedTransaction({ id: request.params.id, wallet: user.wallet, signedTransaction: body.signedTransaction });
    await audit.record({ actor: { type: 'user', id: user.userId }, action: 'trading.signed', target: request.params.id, outcome: 'success', metadata: { intentId: result.intent.id } });
    return {
      signature: result.signature,
      intent: result.intent,
      next: 'POST /v1/trading/intents/:id/submit to broadcast these exact bytes once, then confirm.',
    };
  });

  /**
   * Broadcasts the recorded, signed transaction.
   *
   * The server re-simulates before sending. A failing simulation terminalises the
   * intent without broadcasting. All send paths are idempotency-guarded; an
   * ambiguous send is recorded and must be reconciled — never retried blindly.
   */
  app.post<{ Params: { id: string } }>('/v1/trading/intents/:id/submit', async (request) => {
    const user = requireUser(request);
    await assertTradingOpen();
    const result = await trading.submit({ id: request.params.id, wallet: user.wallet });
    await audit.record({
      actor: { type: 'user', id: user.userId },
      action: 'trading.submit',
      target: request.params.id,
      outcome: 'success',
      metadata: { intentId: result.intent.id, submitted: result.submitted, signature: result.intent.submittedSignature },
    });
    return { cluster: 'mainnet-beta', ...result };
  });

  /**
   * Observation-driven confirmation. This is the only path that may move an
   * intent to `confirmed`, and it requires a definitive cluster report.
   */
  app.post<{ Params: { id: string } }>('/v1/trading/intents/:id/confirm', async (request) => {
    const user = requireUser(request);
    const intent = await trading.confirmSubmitted({ id: request.params.id, wallet: user.wallet });
    await audit.record({
      actor: { type: 'user', id: user.userId },
      action: 'trading.confirm',
      target: request.params.id,
      outcome: intent.status === 'confirmed' ? 'success' : 'failure',
      metadata: { intentId: intent.id, status: intent.status },
    });
    return { cluster: 'mainnet-beta', intent };
  });

  app.post<{ Params: { id: string } }>('/v1/trading/intents/:id/reconcile', async (request) => {
    const user = requireUser(request);
    const results = await trading.reconcileSignatures({ ids: [request.params.id], wallet: user.wallet, reader: context.transaction });
    const entry = results[0];
    if (!entry || entry.status === 'not_found') throw new AppError('INTENT_NOT_FOUND');
    return { cluster: 'mainnet-beta', result: entry };
  });

  app.post('/v1/trading/reconcile', async (request) => {
    const user = requireUser(request);
    const body = z.object({ ids: z.array(z.string().uuid()).min(1).max(20) }).parse(request.body ?? {});
    const results = await trading.reconcileSignatures({ ids: body.ids, wallet: user.wallet, reader: context.transaction });
    return { cluster: 'mainnet-beta', results };
  });

  app.post<{ Params: { id: string } }>('/v1/trading/intents/:id/cancel', async (request) => {
    const user = requireUser(request);
    const result = await trading.cancel({ id: request.params.id, wallet: user.wallet });
    await audit.record({ actor: { type: 'user', id: user.userId }, action: 'trading.cancel', target: request.params.id, outcome: 'success' });
    return result;
  });

  /** Readiness preview: shows what would block a trade without executing anything. */
  app.get('/v1/trading/readiness', async () => {
    const readiness = await health.tradingReadiness();
    const state = capabilityState('trading', env, { ready: readiness.ready && readiness.rpc === 'verified' });
    return {
      cluster: 'mainnet-beta',
      enabled: state.enabled,
      flagSet: state.flagSet,
      missingReleaseRequirements: state.missing,
      runtimeFailures: readiness.failures,
      explanation: state.enabled
        ? 'Trading gates are open.'
        : 'Trading remains closed. All release requirements must be satisfied and the operator flag must be set.',
    };
  });
}
