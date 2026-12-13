import { z } from 'zod';
import type { AppContext } from '../app.js';
import { AppError } from '../errors.js';
import { validateAddress } from '../wallet/balance.js';
import { formatRawAmount } from '../solana/amounts.js';

const addressParam = z.object({ address: z.string().min(32).max(44) });

/**
 * Wallet read surface.
 *
 * Public reads: address validation and finalized SOL balance (no user data).
 * Session-bound reads: token accounts, portfolio and history, because they
 * combine a wallet's holdings with persistence.
 */
export function registerWalletRoutes(context: AppContext): void {
  const { app, balance, tokenAccounts, portfolio, mint, audit, transaction } = context;

  app.get<{ Params: { address: string } }>('/v1/wallets/:address/balance', async (request) => {
    const params = addressParam.parse(request.params);
    try { validateAddress(params.address); } catch { throw new AppError('WALLET_ADDRESS_INVALID'); }
    const result = await balance(params.address);
    return {
      address: params.address,
      cluster: 'mainnet-beta',
      commitment: 'finalized',
      lamports: result.lamports,
      uiAmount: formatRawAmount(result.lamports, 9),
      slot: result.slot,
    };
  });

  app.get<{ Params: { address: string } }>('/v1/wallets/:address/token-accounts', async (request) => {
    const params = addressParam.parse(request.params);
    try { validateAddress(params.address); } catch { throw new AppError('WALLET_ADDRESS_INVALID'); }
    const snapshot = await tokenAccounts(params.address);
    return { address: params.address, cluster: 'mainnet-beta', commitment: 'finalized', ...snapshot };
  });

  app.get<{ Params: { address: string } }>('/v1/wallets/:address/portfolio', async (request, reply) => {
    const params = addressParam.parse(request.params);
    try { validateAddress(params.address); } catch { throw new AppError('WALLET_ADDRESS_INVALID'); }
    const view = await portfolio.snapshot(params.address, request.authUser ? 'user_refresh' : 'wallet_lookup');
    reply.header('Cache-Control', 'no-store');
    return view;
  });

  app.get<{ Params: { address: string }; Querystring: { limit?: string } }>('/v1/wallets/:address/history', async (request) => {
    const params = addressParam.parse(request.params);
    try { validateAddress(params.address); } catch { throw new AppError('WALLET_ADDRESS_INVALID'); }
    const limit = request.query.limit ? Number(request.query.limit) : 25;
    const rows = await portfolio.history(params.address, Number.isFinite(limit) ? limit : 25);
    return { address: params.address, cluster: 'mainnet-beta', snapshots: rows };
  });

  app.get<{ Params: { address: string }; Querystring: { limit?: string } }>('/v1/wallets/:address/signatures', async (request) => {
    const params = addressParam.parse(request.params);
    try { validateAddress(params.address); } catch { throw new AppError('WALLET_ADDRESS_INVALID'); }
    const limit = Math.min(Math.max(Number(request.query.limit ?? 20) || 20, 1), 50);
    const signatures = await context.signatureList(params.address, limit);
    return { address: params.address, cluster: 'mainnet-beta', commitment: 'finalized', signatures };
  });

  app.get<{ Params: { mint: string } }>('/v1/tokens/:mint/mint-info', async (request) => {
    const parsed = z.object({ mint: z.string().min(32).max(44) }).parse(request.params);
    try { validateAddress(parsed.mint); } catch { throw new AppError('TOKEN_MINT_INVALID'); }
    const observation = await mint(parsed.mint);
    return { cluster: 'mainnet-beta', ...observation, metadataVerified: Boolean(observation.metadata) };
  });

  /**
   * Conservative signature observation (preserved from the original read API).
   *
   * A failed lookup is reported as an unavailable RPC rather than a generic
   * error because the client must reconcile, never resubmit.
   */
  app.get<{ Params: { signature: string } }>('/v1/transactions/:signature', async (request) => {
    const parsed = z.object({ signature: z.string().min(64).max(96) }).parse(request.params);
    try {
      const observation = await transaction(parsed.signature);
      return { signature: parsed.signature, cluster: 'mainnet-beta', ...observation };
    } catch (error) {
      request.log.error({ referenceId: request.id, errorType: error instanceof Error ? error.name : 'UnknownError' });
      throw new AppError('SOLANA_RPC_UNAVAILABLE');
    }
  });

  app.get('/v1/wallets/:address/transactions', async (request) => {
    const parsed = z.object({ address: z.string().min(32).max(44) }).parse(request.params);
    try { validateAddress(parsed.address); } catch { throw new AppError('WALLET_ADDRESS_INVALID'); }
    const rows = await context.transactionHistory(parsed.address, request.query ? Number((request.query as { limit?: string }).limit ?? 20) || 20 : 20);
    return { address: parsed.address, cluster: 'mainnet-beta', transactions: rows };
  });

  void audit;
}
