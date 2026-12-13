import { address } from '@solana/kit';
import { createMainnetRpc, verifyMainnet } from '../solana/network.js';
import type { Database } from '../db/client.js';
import { transactions } from '../db/schema.js';
import { eq, desc } from 'drizzle-orm';

export type SignatureSummary = {
  signature: string;
  slot: string | null;
  blockTime: string | null;
  error: boolean | null;
  memo: string | null;
};

export type ActivityReader = (wallet: string, limit: number) => Promise<SignatureSummary[]>;

const MAX_LIMIT = 50;

/**
 * Recent finalized signatures for an address.
 *
 * This is an index of what the RPC knows, not an accounting ledger: block time can
 * be null, memos are optional, and an `error: true` observation may still be a
 * partial instruction failure. Amounts are never inferred from this list.
 */
export function createActivityReader(rpcUrl: string): ActivityReader {
  const rpc = createMainnetRpc(rpcUrl);
  return async (wallet, limit) => {
    const signal = AbortSignal.timeout(12_000);
    await verifyMainnet(rpc, signal);
    const signatures = await rpc.getSignaturesForAddress(address(wallet), {
      limit: Math.min(Math.max(limit, 1), MAX_LIMIT),
      commitment: 'finalized',
    }).send({ abortSignal: signal });
    return signatures.map(item => ({
      signature: String(item.signature),
      slot: item.slot.toString(),
      blockTime: item.blockTime === null || item.blockTime === undefined ? null : new Date(Number(item.blockTime) * 1000).toISOString(),
      error: item.err === null || item.err === undefined ? null : true,
      memo: item.memo ?? null,
    }));
  };
}

export type WalletTransactionRow = {
  signature: string;
  status: string;
  slot: string | null;
  errorKind: string | null;
  intentId: string | null;
  firstSeenAt: string;
  lastReconciledAt: string | null;
};

/** Stored transactions for a wallet: only rows VYRO itself observed are returned. */
export async function storedTransactionHistory(db: Database | undefined, wallet: string, limit: number): Promise<WalletTransactionRow[]> {
  if (!db) return [];
  const rows = await db.select({
    signature: transactions.signature,
    status: transactions.status,
    slot: transactions.slot,
    errorKind: transactions.errorKind,
    intentId: transactions.intentId,
    firstSeenAt: transactions.firstSeenAt,
    lastReconciledAt: transactions.lastReconciledAt,
  }).from(transactions).where(eq(transactions.walletAddress, wallet))
    .orderBy(desc(transactions.firstSeenAt)).limit(Math.min(Math.max(limit, 1), 100));
  return rows.map(row => ({
    signature: row.signature,
    status: row.status,
    slot: row.slot?.toString() ?? null,
    errorKind: row.errorKind,
    intentId: row.intentId,
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastReconciledAt: row.lastReconciledAt?.toISOString() ?? null,
  }));
}
